"""Append-only events and atomic session snapshots; no database dependency."""
from __future__ import annotations
from pathlib import Path
from threading import RLock
from datetime import datetime, timezone
from uuid import uuid4
import csv
import io
import json
import os
import re
import zipfile

VERSION = '2.0.0-beta.2'
SCHEMA = 2
def utc(): return datetime.now(timezone.utc).isoformat()


class Store:
    def __init__(self, root):
        self.root = Path(root); self.root.mkdir(parents=True, exist_ok=True)
        self.lock = RLock()
        self.sequences = {}

    def folder(self, sid):
        if not re.fullmatch(r'[a-f0-9]{32}', sid): raise ValueError('Invalid session ID')
        path = self.root/sid
        if not (path/'session.json').is_file(): raise ValueError('Session not found')
        return path

    def atomic(self, path, obj):
        tmp = path.with_suffix('.tmp')
        with tmp.open('w', encoding='utf-8') as f:
            json.dump(obj, f, ensure_ascii=False, allow_nan=False, indent=2); f.flush(); os.fsync(f.fileno())
        tmp.replace(path)

    def create(self, config, tasks):
        participant = config.get('participant', '')
        if not re.fullmatch(r'[A-Za-z0-9_-]{1,40}', participant):
            raise ValueError('참가자 ID는 영문/숫자/_/- 1–40자로 입력하세요.')
        if not isinstance(tasks, list) or not 1 <= len(tasks) <= 150: raise ValueError('Invalid task list')
        valid = ('WHEEL','BUTTON','SCROLLBAR','LIFT_DISCRETE','LIFT_CONTINUOUS')
        for t in tasks:
            if t.get('condition') not in valid or t.get('document') not in ('code','paper','pdf','chat'):
                raise ValueError('Invalid task condition/document')
        sid = uuid4().hex
        session = dict(session_id=sid, version=VERSION, schema_version=SCHEMA, created_at=utc(),
                       config=config, tasks=tasks, cursor=0, active_attempt=None, trials=[], questionnaires=[])
        with self.lock:
            path=self.root/sid; path.mkdir(); self.atomic(path/'session.json', session)
        return session

    def get(self, sid):
        with self.lock: return json.loads((self.folder(sid)/'session.json').read_text('utf-8'))

    def listing(self):
        results=[]
        with self.lock:
            for path in sorted(self.root.glob('*/session.json'), key=lambda p:p.stat().st_mtime, reverse=True):
                s=json.loads(path.read_text('utf-8'))
                results.append({k:s[k] for k in ('session_id','version','created_at','config','cursor','tasks','trials','questionnaires','active_attempt')})
        return results

    def begin(self, sid, attempt):
        with self.lock:
            s=self.get(sid)
            if s['active_attempt']: raise ValueError('기존 시행을 먼저 복구하거나 중단하세요.')
            if attempt.get('task_index') != s['cursor']: raise ValueError('Task cursor mismatch')
            if not re.fullmatch(r'[a-f0-9-]{36}', attempt.get('attempt_id','')): raise ValueError('Invalid attempt ID')
            s['active_attempt']=attempt
            self.atomic(self.folder(sid)/'session.json',s)
            return s

    def events(self, sid, events):
        if not isinstance(events,list) or len(events)>2000: raise ValueError('Invalid event batch')
        with self.lock:
            path=self.folder(sid)
            if sid not in self.sequences:
                self.sequences[sid]=set()
                for fn in ('events.jsonl','sensor.jsonl'):
                    if (path/fn).exists():
                        for line in (path/fn).read_text('utf-8').splitlines():
                            self.sequences[sid].add(json.loads(line)['event_id'])
            fresh=[]
            for e in events:
                if not isinstance(e,dict) or not isinstance(e.get('event_id'),str) or len(e['event_id'])>100:
                    raise ValueError('Invalid event ID')
                # Do not mutate the deduplication set until all records validate.
                json.dumps(e, allow_nan=False)
                if e['event_id'] not in self.sequences[sid] and all(e['event_id']!=f['event_id'] for f in fresh): fresh.append(e)
            for fn, subset in [('events.jsonl',[e for e in fresh if e.get('type')!='sensor']),('sensor.jsonl',[e for e in fresh if e.get('type')=='sensor'])]:
                if subset:
                    with (path/fn).open('a',encoding='utf-8') as f:
                        for e in subset: f.write(json.dumps(dict(e,session_id=sid),ensure_ascii=False,allow_nan=False)+'\n')
                        f.flush(); os.fsync(f.fileno())
            self.sequences[sid].update(e['event_id'] for e in fresh)
            return len(fresh)

    def finish(self,sid,result,advance):
        with self.lock:
            s=self.get(sid)
            if any(t['attempt_id']==result.get('attempt_id') for t in s['trials']): return s
            active=s['active_attempt']
            if not active or active['attempt_id']!=result.get('attempt_id'): raise ValueError('Attempt mismatch')
            if result.get('status') not in ('success','timeout','interrupted','aborted'): raise ValueError('Invalid result status')
            s['trials'].append(dict(active,**result,saved_at=utc()))
            s['active_attempt']=None
            if advance: s['cursor']+=1
            self.atomic(self.folder(sid)/'session.json',s)
            self.write_csv(self.folder(sid)/'trials.csv', s['trials'])
            return s

    def questionnaire(self,sid,q):
        for key in ('control','comfort','fatigue'):
            if type(q.get(key)) is not int or not 1<=q[key]<=7: raise ValueError('응답은 1–7점입니다.')
        with self.lock:
            s=self.get(sid); s['questionnaires'].append(dict(q,saved_at=utc()))
            self.atomic(self.folder(sid)/'session.json',s)
            self.write_csv(self.folder(sid)/'questionnaire.csv',s['questionnaires'])

    @staticmethod
    def csv_text(rows):
        if not rows: return '\ufeff'
        keys=list(dict.fromkeys(k for r in rows for k in r))
        out=io.StringIO(); w=csv.DictWriter(out,fieldnames=keys);w.writeheader()
        for row in rows:
            values={k:json.dumps(v,ensure_ascii=False) if isinstance(v,(dict,list)) else v for k,v in row.items()}
            # Avoid spreadsheet formula execution for user-entered values.
            values={k:"'"+v if isinstance(v,str) and v.startswith(('=','+','-','@')) else v for k,v in values.items()}
            w.writerow(values)
        return '\ufeff'+out.getvalue()

    def write_csv(self,path,rows): path.write_text(self.csv_text(rows),encoding='utf-8')

    def export(self,sid):
        with self.lock:
            s=self.get(sid);path=self.folder(sid)
            out=io.BytesIO()
            with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
                z.writestr('session.json',json.dumps(s,ensure_ascii=False,indent=2))
                z.writestr('trials.csv',self.csv_text(s['trials']))
                z.writestr('questionnaire.csv',self.csv_text(s['questionnaires']))
                for fn in ('events.jsonl','sensor.jsonl'):
                    z.writestr(fn,(path/fn).read_bytes() if (path/fn).exists() else b'')
            return out.getvalue()

    def event_list(self,sid,attempt):
        with self.lock:
            p=self.folder(sid)/'events.jsonl'
            return [e for line in p.read_text('utf-8').splitlines() if (e:=json.loads(line)).get('attempt_id')==attempt] if p.exists() else []
