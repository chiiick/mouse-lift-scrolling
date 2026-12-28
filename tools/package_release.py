"""Build a source distribution without user sessions, caches or QA screenshots."""
from pathlib import Path
import argparse, hashlib, json, zipfile
ROOT=Path(__file__).resolve().parents[1]
EXCLUDED={'data','node_modules','__pycache__','.git','.venv','qa_visual'}
def package(output):
 files=[p for p in ROOT.rglob('*') if p.is_file() and p.name != 'RELEASE_MANIFEST.json' and not EXCLUDED.intersection(p.relative_to(ROOT).parts) and p.suffix not in ('.pyc','.zip','.tmp')]
 manifest={str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(files)}
 with zipfile.ZipFile(output,'w',zipfile.ZIP_DEFLATED) as z:
  for p in sorted(files):z.write(p,ROOT.name+'/'+str(p.relative_to(ROOT)))
  z.writestr(ROOT.name+'/RELEASE_MANIFEST.json',json.dumps({'version':'2.0.0-beta.2','schema':2,'sha256':manifest},indent=2))
 return output,len(files)
if __name__=='__main__':
 parser=argparse.ArgumentParser();parser.add_argument('--output',type=Path,default=ROOT.parent/'MouseLift_Lab_v2_2.0.0-beta.2.zip');a=parser.parse_args();out,n=package(a.output);print(f'{out} ({n} files, {out.stat().st_size:,} bytes)')
