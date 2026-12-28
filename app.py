"""Offline local experiment service. Python 3.10+; demo needs only stdlib."""
from __future__ import annotations
import argparse, atexit, json, mimetypes, sys, threading, time, webbrowser
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
from core import ScrollEngine
from serial_bridge import SerialBridge
from ble_bridge import BLEBridge
from storage import Store, VERSION
from wheel_windows import NativeWheelController

ROOT=Path(__file__).resolve().parent
STATIC=ROOT/'static'
engine=ScrollEngine();bridge=SerialBridge(engine);ble=BLEBridge(engine);wheel=NativeWheelController(engine)
store=Store(ROOT/'data')
lease_lock=threading.RLock();lease={'session_id':None,'until':0,'owner':None}

def cleanup():
    wheel.disable();bridge.disconnect()
    try:ble.disconnect()
    except Exception:pass
atexit.register(cleanup)

def active(): return lease['session_id'] if lease['until']>time.monotonic() else None

class Handler(BaseHTTPRequestHandler):
    server_version='MouseLiftLab/'+VERSION
    protocol_version='HTTP/1.1'
    def log_message(self,fmt,*args):
        if '/api/' not in self.path: print(fmt%args)
    def response(self,status,body,mime='application/json; charset=utf-8',filename=None):
        if isinstance(body,str):body=body.encode('utf-8')
        self.send_response(status);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(body)))
        self.send_header('Cache-Control','no-store');self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('X-Frame-Options','DENY')
        if filename:self.send_header('Content-Disposition',f'attachment; filename="{filename}"')
        self.end_headers()
        try:self.wfile.write(body)
        except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):pass
    def js(self,status=200,**data):self.response(status,json.dumps(data,ensure_ascii=False,allow_nan=False))
    def state(self):return dict(version=VERSION,sensor=engine.snapshot(),serial=bridge.snapshot(),ble=ble.snapshot(),wheel=wheel.snapshot(),active_session=active())
    def stream(self):
        self.send_response(200);self.send_header('Content-Type','text/event-stream');self.send_header('Cache-Control','no-store')
        self.send_header('Connection','close');self.end_headers();self.close_connection=True
        try:
            while True:
                self.wfile.write(('data: '+json.dumps(engine.snapshot(),allow_nan=False)+'\n\n').encode());self.wfile.flush()
                time.sleep(.02)
        except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):pass
    def do_GET(self):
        p=urlparse(self.path);path=p.path
        try:
            if path=='/api/state':return self.js(ok=True,**self.state())
            if path=='/api/stream':return self.stream()
            if path=='/api/ports':return self.js(ok=True,ports=bridge.ports())
            if path=='/api/sessions':return self.js(ok=True,sessions=store.listing())
            if path.startswith('/api/session/'):
                parts=path.split('/');sid=parts[3]
                if len(parts)==4:return self.js(ok=True,session=store.get(sid))
                if parts[4]=='export.zip':return self.response(200,store.export(sid),'application/zip',f'MouseLift_{sid[:8]}.zip')
                if parts[4]=='events':return self.js(ok=True,events=store.event_list(sid,parse_qs(p.query).get('attempt',[''])[0]))
            if path=='/':path='/static/index.html'
            if path.startswith('/static/'):
                f=(STATIC/path[8:]).resolve()
                if not f.is_relative_to(STATIC.resolve()) or not f.is_file():return self.response(404,'Not found','text/plain')
                mime='text/javascript' if f.suffix=='.mjs' else mimetypes.guess_type(str(f))[0]
                return self.response(200,f.read_bytes(),mime or 'application/octet-stream')
            self.js(404,ok=False,error='Not found')
        except (ValueError,KeyError,TypeError) as e:self.js(400,ok=False,error=str(e))
        except Exception as e:self.js(500,ok=False,error=str(e))
    def do_POST(self):
        try:
            origin=self.headers.get('Origin')
            if origin and origin not in (f'http://127.0.0.1:{self.server.server_port}',f'http://localhost:{self.server.server_port}'):
                return self.js(403,ok=False,error='Local origin required')
            n=int(self.headers.get('Content-Length','0'))
            if not 0<=n<=2_000_000:raise ValueError('Payload too large')
            b=json.loads(self.rfile.read(n) or b'{}',parse_constant=lambda _:(_ for _ in ()).throw(ValueError('Nonfinite JSON')))
            if not isinstance(b,dict):raise ValueError('Object required')
            p=urlparse(self.path).path
            if p=='/api/session':return self.js(ok=True,session=store.create(b['config'],b['tasks']))
            if p in ('/api/lease','/api/release'):
                sid=b['session_id'];store.folder(sid);owner=b['owner']
                with lease_lock:
                    if active() and (active()!=sid or lease['owner']!=owner):raise ValueError('다른 실험 창이 사용 중입니다. 닫은 뒤 5초 후 다시 시도하세요.')
                    if p=='/api/release':lease.update(session_id=None,until=0,owner=None)
                    else:
                        wheel.disable()
                        if wheel.snapshot()['enabled']:raise ValueError('Could not disable Windows wheel hook')
                        lease.update(session_id=sid,until=time.monotonic()+5,owner=owner)
                return self.js(ok=True,wheel=wheel.snapshot())
            if p.startswith('/api/session/'):
                _,_,_,sid,action=p.split('/')
                if action=='events':return self.js(ok=True,accepted=store.events(sid,b['events']))
                if action=='begin':return self.js(ok=True,session=store.begin(sid,b['attempt']))
                if action=='finish':return self.js(ok=True,session=store.finish(sid,b['result'],b.get('advance',False)))
                if action=='questionnaire':store.questionnaire(sid,b);return self.js(ok=True)
            # The device configuration is frozen while an experiment owns its lease.
            with lease_lock:
                if active() and p in ('/api/settings','/api/source','/api/connect','/api/disconnect','/api/calibrate','/api/wheel','/api/ble/scan','/api/ble/connect'):
                    raise ValueError('실험을 종료한 뒤 장치 설정을 변경하세요.')
                if p=='/api/demo':
                    if engine.source!='demo':raise ValueError('Not in simulation mode')
                    if not engine.push(float(b['distance_mm']),'demo'):raise ValueError('Invalid distance')
                    return self.js(ok=True)
                if p in ('/api/source','/api/disconnect'):
                    ble.disconnect();bridge.disconnect();engine.change_source('demo');return self.js(ok=True)
                if p=='/api/connect':ble.disconnect();bridge.connect(b['port'],b.get('baudrate',115200));return self.js(ok=True)
                if p=='/api/ble/scan':return self.js(ok=True,devices=ble.scan())
                if p=='/api/ble/connect':
                    bridge.disconnect();ble.connect(b['address']);return self.js(ok=True,ble=ble.snapshot())
                if p=='/api/calibrate':
                    rest,sigma=engine.calibrate();return self.js(ok=True,rest_mm=rest,sigma_mm=sigma)
                if p=='/api/settings':engine.update_config(b);return self.js(ok=True)
                if p=='/api/wheel':
                    if type(b.get('enabled')) is not bool:raise ValueError('Boolean required')
                    if b['enabled']:wheel.enable()
                    else:wheel.disable()
                    return self.js(ok=True,wheel=wheel.snapshot())
            self.js(404,ok=False,error='Not found')
        except (ValueError,KeyError,TypeError) as e:self.js(400,ok=False,error=str(e))
        except Exception as e:self.js(500,ok=False,error=str(e))

def make_server(port):return ThreadingHTTPServer(('127.0.0.1',port),Handler)

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--port',type=int,default=8765)
    parser.add_argument('--data-dir',type=Path);parser.add_argument('--no-browser',action='store_true');args=parser.parse_args()
    if args.data_dir:store=Store(args.data_dir)
    try:
        server=make_server(args.port)
        if not args.no_browser:threading.Timer(.5,lambda:webbrowser.open(f'http://127.0.0.1:{args.port}')).start()
        print(f'MouseLift Lab {VERSION} | http://127.0.0.1:{args.port} | Ctrl+C to stop')
        with server:server.serve_forever(.25)
    except OSError as e:print(f'서버를 시작할 수 없습니다: {e}\n다른 창을 닫거나 python app.py --port 8766 으로 실행하세요.');sys.exit(1)
    except KeyboardInterrupt:pass
    finally:cleanup()
