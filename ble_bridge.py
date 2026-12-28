"""Optional BLE distance input. A single asyncio loop owns all Bleak objects."""
import asyncio
from concurrent.futures import TimeoutError as FutureTimeoutError
from threading import RLock, Thread
from core import push_sensor_line

try:
    from bleak import BleakClient, BleakScanner
except ImportError:
    BleakClient = BleakScanner = None

SERVICE_UUID = '7a7e1000-8b1d-4ce8-9a67-9d2c80f57b30'
DISTANCE_UUID = '7a7e1001-8b1d-4ce8-9a67-9d2c80f57b30'


class BLEBridge:
    def __init__(self, engine):
        self.engine = engine
        self._lock = RLock()
        self._loop = None
        self._thread = None
        self._task = None
        self._devices = {}
        self._generation = 0
        self._buffer = bytearray()
        self.address = self.name = None
        self.status = 'disconnected'
        self.error = ''
        self.lines_received = self.reconnects = 0

    def _submit(self, factory, timeout=15):
        if BleakScanner is None:
            raise RuntimeError('BLE 드라이버가 없습니다. install_ble.bat 실행 후 서버를 재시작하세요.')
        with self._lock:
            if self._loop is None:
                self._loop = asyncio.new_event_loop()
                self._thread = Thread(target=self._loop.run_forever, daemon=True)
                self._thread.start()
            loop = self._loop
        future = asyncio.run_coroutine_threadsafe(factory(), loop)
        try:
            return future.result(timeout=timeout)
        except FutureTimeoutError:
            future.cancel()
            raise RuntimeError('BLE 작업 시간이 초과됐습니다. Bluetooth와 안테나를 확인하세요.')

    def scan(self):
        return self._submit(self._scan)

    async def _scan(self):
        if self._task and not self._task.done():
            raise ValueError('연결을 해제한 뒤 다시 검색하세요.')
        found = await BleakScanner.discover(timeout=5, return_adv=True, service_uuids=[SERVICE_UUID])
        # Only expose devices advertising this prototype's service, not unrelated devices.
        self._devices = {d.address: (d, adv) for d, adv in found.values()
                         if SERVICE_UUID in [u.lower() for u in adv.service_uuids]}
        return [{'address': address, 'name': adv.local_name or d.name or 'MouseLift-S3',
                 'rssi': adv.rssi} for address, (d, adv) in self._devices.items()]

    def connect(self, address):
        if not isinstance(address, str) or not address:
            raise ValueError('BLE 검색 후 장치를 선택하세요.')
        self._submit(lambda: self._start(address), timeout=6)

    async def _start(self, address):
        if address not in self._devices:
            raise ValueError('BLE 검색 후 목록에서 장치를 선택하세요.')
        await self._stop()
        device, adv = self._devices[address]
        self.engine.change_source('ble')
        with self._lock:
            self.address = address
            self.name = adv.local_name or device.name or 'MouseLift-S3'
            self.error = ''
            self.lines_received = self.reconnects = 0
            self.status = 'connecting'
        self._task = asyncio.create_task(self._run(device))

    async def _run(self, device):
        try:
            while True:
                self._generation += 1
                generation = self._generation
                self._buffer.clear()
                gone = asyncio.Event()
                try:
                    async with BleakClient(device, disconnected_callback=lambda _: gone.set(), timeout=10) as client:
                        # State is updated before subscribing: an immediate notification is valid.
                        with self._lock:
                            self.status = 'connected'
                            self.error = ''
                        await client.start_notify(DISTANCE_UUID,
                            lambda sender, data: self._notification(generation, data))
                        await gone.wait()
                        raise ConnectionError('BLE 연결 끊김 · 재연결 후 영점을 다시 보정하세요.')
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    with self._lock:
                        self.status = 'reconnecting'
                        self.error = str(exc)
                        self.reconnects += 1
                finally:
                    self._generation += 1
                    self._buffer.clear()
                    # Clear the calibration after a link drop. Do not resume an old gain.
                    if self.engine.source == 'ble':
                        self.engine.change_source('ble')
                await asyncio.sleep(2)
        finally:
            with self._lock:
                self.status = 'disconnected'

    def _notification(self, generation, data):
        if generation != self._generation or self.status != 'connected':
            return
        self._buffer.extend(data)
        if len(self._buffer) > 512:
            self._buffer.clear()
            self.engine.invalidate('ble', 'BLE 메시지가 너무 깁니다.')
            return
        while b'\n' in self._buffer:
            line, _, rest = self._buffer.partition(b'\n')
            self._buffer = bytearray(rest)
            if push_sensor_line(self.engine, line.decode('utf-8', errors='replace'), 'ble'):
                with self._lock:
                    self.lines_received += 1

    async def _stop(self):
        task, self._task = self._task, None
        self._generation += 1
        if task:
            task.cancel()
            try:
                await asyncio.wait_for(task, 3)
            except asyncio.CancelledError:
                pass
        with self._lock:
            self.status = 'disconnected'
            self.address = self.name = None
        self._buffer.clear()
        self.engine.invalidate('ble', 'BLE 연결 해제')

    def disconnect(self):
        if self._loop is not None:
            self._submit(self._stop, timeout=5)

    def snapshot(self):
        with self._lock:
            return dict(driver_installed=BleakScanner is not None, status=self.status,
                        connected=self.status == 'connected', address=self.address, name=self.name,
                        lines_received=self.lines_received, reconnects=self.reconnects, error=self.error)
