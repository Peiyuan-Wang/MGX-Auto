"""Exercise a clean Mac ZIP twice with a temporary home and no external calls."""
import subprocess, tempfile, sys, json, urllib.request, re
from pathlib import Path
if sys.platform != 'darwin':
 raise SystemExit('Run this Mac launcher smoke test on macOS.')
if not __debug__:
 raise RuntimeError('Please run the validation without -O')
source = Path(__file__).resolve().parents[1] / 'dist' / 'MGX-Auto-0.15.1-Mac-免安装版.zip'
with tempfile.TemporaryDirectory() as tmp:
 home=Path(tmp)
 app=home/'临时 MGX 测试'
 app.mkdir()
 subprocess.run(['/usr/bin/unzip','-q',str(source),'-d',str(app)],check=True)
 env={'HOME':str(home),'PATH':'/usr/bin:/bin','LANG':'en_US.UTF-8'}
 urls=[]
 for i in [0,1]:
  proc=subprocess.Popen([str(app/'Start-Mac.command'),'--no-open'],cwd=home,env=env,stdout=subprocess.PIPE,text=True)
  try:
   line=proc.stdout.readline()
   print(line.strip())
   origin=re.search('http://127.0.0.1:[0-9]+',line).group(0)
   urls.append(origin)
   opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
   def load(data=None,endpoint='rubrics'):
    req=urllib.request.Request(origin+'/v1/'+endpoint,headers={'Origin':origin,'X-MGX':'1','Content-Type':'application/json'},data=json.dumps(data).encode() if data else None)
    with opener.open(req,timeout=4) as r: return json.load(r)
   assert b'id="rubricDialog"' in opener.open(origin,timeout=5).read()
   d=load()
   if i==0:
    assert d['revision']=='empty'
    d['book']['scopes']['sam']['rules'].append(dict(enabled=True,text='切面核查'))
    saved=load(d)
   else: assert d==saved
   study=load(endpoint='study')
   if i==0:
    assert study['book']['version']==2 and len(study['book']['projects'][0]['groups'])==2
    study['book']['projects'][0]['groups'].append(dict(capacity=12,id='272cb6fc-d6f8-4a8c-929d-b42bd109104e',name='复核对照'))
    stored=load(study,'study')
   else: assert study==stored
  finally:
   proc.terminate();proc.wait(timeout=5)
 assert (home/'.config/mgx-auto/rubrics.json').is_file()
 assert (home/'.config/mgx-auto/study-v15.sqlite').is_file()
 print('Verified bundled Mac launcher in a Chinese path with restart and rule + study persistence.',len(set(urls)),'port(s)')
