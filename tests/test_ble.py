import asyncio
import unittest
from types import SimpleNamespace
from unittest.mock import patch
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from core import ScrollEngine, push_sensor_line
from ble_bridge import BLEBridge, SERVICE_UUID, DISTANCE_UUID


class BLEFramingTests(unittest.TestCase):
    def setUp(self):
        self.engine = ScrollEngine()
        self.engine.change_source('ble')
        self.bridge = BLEBridge(self.engine)
        self.bridge.status = 'connected'
        self.bridge._generation = 3

    def test_fragmented_multiple_lines_and_explicit_invalid(self):
        b = self.bridge
        b._notification(3, b'DIST_M')
        self.assertEqual(self.engine.sample_seq, 0)
        b._notification(3, b'M,20\nDIST_MM,21\n')
        self.assertEqual(self.engine.sample_seq, 2)
        self.assertEqual(b.lines_received, 2)
        self.engine.rest_mm = 13
        self.engine.lifted = True
        self.assertEqual(self.engine.current_gain(), 4)
        b._notification(3, b'INVALID,TIMEOUT\n')
        self.assertEqual(self.engine.current_gain(), 1)
        self.assertFalse(self.engine.snapshot()['fresh'])

    def test_late_callbacks_overlong_data_and_wrong_source(self):
        b = self.bridge
        b._notification(2, b'DIST_MM,50\n')
        self.assertEqual(self.engine.sample_seq, 0)
        b._notification(3, b'x' * 513)
        self.assertFalse(self.engine.snapshot()['fresh'])
        b._notification(3, b'DIST_MM,20\n')
        self.assertEqual(self.engine.sample_seq, 1)
        self.engine.change_source('demo')
        b._notification(3, b'DIST_MM,50\n')
        self.assertEqual(self.engine.raw_mm, None)
        push_sensor_line(self.engine, 'INVALID,TIMEOUT', 'ble')
        self.assertEqual(self.engine.last_error, '')

    def test_usb_invalid_json_also_clears_gain_without_waiting_for_stale(self):
        e = self.engine
        e.change_source('serial')
        e.rest_mm = 13
        push_sensor_line(e, 'DIST_MM,30', 'serial')
        push_sensor_line(e, 'DIST_MM,30', 'serial')
        self.assertEqual(e.current_gain(), 4)
        push_sensor_line(e, '{"valid":false}', 'serial')
        self.assertEqual(e.current_gain(), 1)


class BLELifecycleTests(unittest.IsolatedAsyncioTestCase):
    async def test_scan_filters_service_and_requires_selected_device(self):
        device = SimpleNamespace(address='AA', name='MouseLift-S3')
        adv = SimpleNamespace(service_uuids=[SERVICE_UUID.upper()], local_name='MouseLift-S3', rssi=-50)
        other = SimpleNamespace(address='BB', name='unrelated')
        class Scanner:
            @staticmethod
            async def discover(**kwargs):
                return {'AA': (device, adv), 'BB': (other, SimpleNamespace(service_uuids=[], local_name='other'))}
        b = BLEBridge(ScrollEngine())
        with patch('ble_bridge.BleakScanner', Scanner):
            result = await b._scan()
        self.assertEqual([x['address'] for x in result], ['AA'])
        with self.assertRaises(ValueError):
            await b._start('BB')

    async def test_link_drop_reconnect_clears_calibration_and_stop_cancels_retry(self):
        clients = []
        class Client:
            def __init__(self, device, disconnected_callback, timeout):
                self.disconnected_callback = disconnected_callback
                self.callback = None
                self.closed = False
                clients.append(self)
            async def __aenter__(self): return self
            async def __aexit__(self, *args): self.closed = True
            async def start_notify(self, uuid, callback):
                self.uuid = uuid
                self.callback = callback
        e = ScrollEngine()
        b = BLEBridge(e)
        device = SimpleNamespace(address='AA', name='MouseLift-S3')
        b._devices['AA'] = (device, SimpleNamespace(local_name='MouseLift-S3'))
        async def until(predicate):
            end = asyncio.get_running_loop().time() + 4
            while not predicate():
                if asyncio.get_running_loop().time() > end:
                    self.fail('BLE lifecycle did not reach expected state')
                await asyncio.sleep(.005)
        with patch('ble_bridge.BleakClient', Client):
            try:
                await b._start('AA')
                await until(lambda: clients and clients[-1].callback)
                first = clients[0]
                self.assertEqual(first.uuid, DISTANCE_UUID)
                first.callback(None, bytearray(b'DIST_MM,20\n'))
                e.rest_mm = 13
                e.lifted = True
                first.disconnected_callback(first)
                await until(lambda: b.status == 'reconnecting')
                self.assertFalse(e.snapshot()['fresh'])
                self.assertIsNone(e.rest_mm)
                first.callback(None, bytearray(b'DIST_MM,99\n'))
                self.assertIsNone(e.raw_mm)
                await until(lambda: len(clients) == 2 and clients[-1].callback)
                self.assertEqual(b.status, 'connected')
                self.assertIsNone(e.rest_mm)
            finally:
                await b._stop()
        self.assertEqual(b.status, 'disconnected')
        self.assertTrue(all(c.closed for c in clients))
        self.assertIsNone(b._task)
