"""USB serial reader. pyserial optional: demo works with Python stdlib alone."""
from threading import Event, Thread, RLock
from typing import Optional
from core import ScrollEngine, push_sensor_line

try:
    import serial
    from serial.tools import list_ports
except ImportError:
    serial = None
    list_ports = None


class SerialBridge:
    def __init__(self, engine: ScrollEngine):
        self.engine = engine
        self._stop = Event()
        self._thread: Optional[Thread] = None
        self._lock = RLock()
        self.port = None
        self.baudrate = 115200
        self.connected = False
        self.error = ''
        self.lines_received = 0

    def ports(self):
        if list_ports is None:
            raise RuntimeError('pyserial is required for USB serial input. Install: pip install pyserial')
        return [{'port': p.device, 'label': p.description or p.device} for p in list_ports.comports()]

    def connect(self, port, baudrate=115200):
        if serial is None:
            raise RuntimeError('pyserial is not installed. Run: pip install pyserial')
        if not isinstance(port, str) or not port.strip():
            raise ValueError('Select a serial port')
        baudrate = int(baudrate)
        if baudrate not in (9600, 19200, 38400, 57600, 115200, 230400):
            raise ValueError('Unsupported baud rate')
        self.disconnect()
        ser = serial.Serial(port=port.strip(), baudrate=baudrate, timeout=0.15)
        self.engine.change_source('serial')
        with self._lock:
            self.port = port.strip()
            self.baudrate = baudrate
            self.error = ''
            self.connected = True
            self.lines_received = 0
            self._stop.clear()
            self._thread = Thread(target=self._read_loop, args=(ser,), daemon=True)
            self._thread.start()

    def _read_loop(self, ser):
        try:
            while not self._stop.is_set():
                raw = ser.readline()
                if not raw:
                    continue
                if push_sensor_line(self.engine, raw.decode('utf-8', errors='replace'), 'serial'):
                    with self._lock:
                        self.lines_received += 1
        except (OSError, serial.SerialException) as e:
            with self._lock:
                self.error = str(e)
        finally:
            self.engine.invalidate('serial', 'USB 연결 종료')
            try: ser.close()
            except Exception: pass
            with self._lock:
                self.connected = False

    def disconnect(self):
        self.engine.invalidate('serial', 'USB 연결 해제')
        with self._lock:
            self._stop.set()
            t = self._thread
        if t is not None and t.is_alive():
            t.join(timeout=0.8)
        with self._lock:
            self.connected = False
            self._thread = None
            self.port = None

    def snapshot(self):
        with self._lock:
            return {'connected': self.connected, 'port': self.port,
                    'baudrate': self.baudrate, 'lines_received': self.lines_received,
                    'error': self.error, 'driver_installed': serial is not None}
