import io,json,tempfile,threading,time,unittest,zipfile
from pathlib import Path
from unittest.mock import patch
from urllib.request import Request,build_opener,ProxyHandler
from urllib.error import HTTPError
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from core import ScrollEngine,parse_distance_line
from storage import Store
import app

class SensorTests(unittest.TestCase):
 def test_protocol(self):
  for s in ['DIST_MM,25.3','25.3','{"distance_mm":25.3}','DIST_CM,2.53']:
   self.assertAlmostEqual(parse_distance_line(s),25.3)
  for s in ['nan','inf','-2','{"distance_mm":false}','{"distance_mm":25,"valid":false}','{"distance_mm":25,"status":"error"}','nonsense']:
   self.assertIsNone(parse_distance_line(s))
 def calibrated(self):
  e=ScrollEngine();e.config.median_window=1
  with patch('core.monotonic',return_value=100.):
   for i in range(20):e.recent_raw.append((99.+i*.05,13.))
   e.last_read_mono=99.95;e.calibrate()
  return e
 def test_hysteresis_confirmation_and_stale(self):
  e=self.calibrated()
  with patch('core.monotonic',return_value=100.1):
   e.push(20.,'demo');self.assertEqual(e.current_gain(),1);e.push(20.,'demo');self.assertEqual(e.current_gain(),4)
   e.push(17.,'demo');self.assertEqual(e.current_gain(),4);e.push(15.,'demo');self.assertEqual(e.current_gain(),1)
  with patch('core.monotonic',return_value=102.):self.assertEqual(e.current_gain(),1)
 def test_continuous_does_not_require_binary_activation(self):
  e=self.calibrated();e.update_config({'mapping':'continuous'})
  with patch('core.monotonic',return_value=100.1):e.push(17.,'demo');self.assertGreater(e.current_gain(),1);self.assertFalse(e.lifted)
 def test_invalid_input_resets_gain_and_bad_config_cannot_apply(self):
  e=self.calibrated()
  with patch('core.monotonic',return_value=100.1):
   e.push(30.,'demo');e.push(30.,'demo');self.assertEqual(e.current_gain(),4)
   e.push(float('nan'),'demo');self.assertEqual(e.current_gain(),1)
  before=e.config
  with self.assertRaises(ValueError):e.update_config({'lift_off_mm':99})
  self.assertIs(e.config,before)
 def test_switch_source_requires_recalibration(self):
  e=self.calibrated();e.change_source('serial');self.assertIsNone(e.rest_mm);self.assertFalse(e.push(20.,'demo'))
 def test_calibration_requires_enough_stable_time(self):
  e=ScrollEngine();e.push(13.,'demo')
  with self.assertRaises(ValueError):e.calibrate()

class StoreTests(unittest.TestCase):
 def setUp(self):self.tmp=tempfile.TemporaryDirectory();self.store=Store(self.tmp.name);self.session=self.store.create({'participant':'P001'},[{'condition':'WHEEL','document':'code'}]);self.sid=self.session['session_id']
 def tearDown(self):self.tmp.cleanup()
 def test_idempotent_events_survive_service_restart(self):
  event={'event_id':'e1','attempt_id':'a','type':'wheel','delta_y':120}
  self.assertEqual(self.store.events(self.sid,[event,event]),1);self.assertEqual(Store(self.tmp.name).events(self.sid,[event]),0)
  self.assertEqual(len(self.store.event_list(self.sid,'a')),1)
 def test_finish_once_and_export_consistent(self):
  aid='12345678-1234-1234-1234-123456789012';self.store.begin(self.sid,{'attempt_id':aid,'task_index':0})
  result={'attempt_id':aid,'status':'success','duration_ms':1200}
  self.store.finish(self.sid,result,True);s=self.store.finish(self.sid,result,True);self.assertEqual(s['cursor'],1);self.assertEqual(len(s['trials']),1)
  with zipfile.ZipFile(io.BytesIO(self.store.export(self.sid))) as z:
   self.assertEqual(len(json.loads(z.read('session.json'))['trials']),1);self.assertIn('1200',z.read('trials.csv').decode('utf-8'))
 def test_interruption_keeps_cursor_for_retry(self):
  aid='12345678-1234-1234-1234-123456789012';self.store.begin(self.sid,{'attempt_id':aid,'task_index':0});s=self.store.finish(self.sid,{'attempt_id':aid,'status':'interrupted'},False);self.assertEqual(s['cursor'],0);self.assertIsNone(s['active_attempt'])
 def test_invalid_event_batch_is_atomic_and_path_cannot_escape(self):
  with self.assertRaises(ValueError):self.store.events(self.sid,[{'event_id':'good'},{}])
  self.assertEqual(self.store.events(self.sid,[{'event_id':'good'}]),1)
  with self.assertRaises(ValueError):self.store.folder('../../etc')

class APITests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.tmp=tempfile.TemporaryDirectory();app.store=Store(cls.tmp.name);cls.server=app.make_server(0);cls.port=cls.server.server_port;cls.thread=threading.Thread(target=cls.server.serve_forever,daemon=True);cls.thread.start();cls.client=build_opener(ProxyHandler({}))
 @classmethod
 def tearDownClass(cls):cls.server.shutdown();cls.server.server_close();cls.tmp.cleanup()
 def call(self,path,body=None):
  req=Request(f'http://127.0.0.1:{self.port}/api/'+path,data=None if body is None else json.dumps(body).encode(),headers={'Content-Type':'application/json'})
  with self.client.open(req,timeout=3) as r:return json.load(r)
 def test_lease_freezes_config_and_release_restores_it(self):
  s=self.call('session',{'config':{'participant':'Ptest'},'tasks':[{'condition':'BUTTON','document':'code'}]})['session'];sid=s['session_id']
  self.call('lease',{'session_id':sid,'owner':'test'})
  with self.assertRaises(HTTPError):self.call('settings',{'mapping':'continuous'})
  self.call('release',{'session_id':sid,'owner':'test'});self.call('settings',{'mapping':'continuous'})
 def test_sse_contains_source_sequence_and_gain(self):
  with self.client.open(f'http://127.0.0.1:{self.port}/api/stream',timeout=3) as r:
   line=r.readline().decode();self.assertTrue(line.startswith('data: '));s=json.loads(line[6:]);self.assertIn('sample_seq',s);self.assertIn('source',s);self.assertIn('gain',s)
 def test_origin_guard_and_static_modules(self):
  req=Request(f'http://127.0.0.1:{self.port}/api/demo',data=b'{"distance_mm":13}',headers={'Origin':'https://unrelated.example'})
  with self.assertRaises(HTTPError) as caught:self.client.open(req)
  self.assertEqual(caught.exception.code,403)
  with self.client.open(f'http://127.0.0.1:{self.port}/static/js/experiment.mjs') as r:self.assertIn('javascript',r.headers['Content-Type'])
 def test_ble_api_selection_state_and_lease_guard(self):
  with patch.object(app.ble,'scan',return_value=[{'address':'AA','name':'MouseLift-S3','rssi':-50}]) as scan, patch.object(app.ble,'connect') as connect:
   self.assertEqual(self.call('ble/scan',{})['devices'][0]['address'],'AA')
   self.call('ble/connect',{'address':'AA'});connect.assert_called_once_with('AA')
   self.assertIn('ble',self.call('state'))
   s=self.call('session',{'config':{'participant':'Pble'},'tasks':[{'condition':'LIFT_CONTINUOUS','document':'code'}]})['session'];sid=s['session_id']
   self.call('lease',{'session_id':sid,'owner':'ble-test'})
   try:
    for endpoint in ['ble/scan','ble/connect','disconnect']:
     with self.assertRaises(HTTPError):self.call(endpoint,{'address':'AA'})
    self.assertEqual(scan.call_count,1);self.assertEqual(connect.call_count,1)
   finally:self.call('release',{'session_id':sid,'owner':'ble-test'})

if __name__=='__main__':unittest.main(verbosity=2)
