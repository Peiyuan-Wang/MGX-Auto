"""Build the standalone editor and service UI from identical script sources."""
from pathlib import Path
import os, html, re, subprocess
here=Path(__file__).resolve().parent
os.chdir(here)
out=here/'dist'
out.mkdir(exist_ok=True)
node=os.environ.get('NODE','node')
def read(f):
    return Path(f).read_text(encoding='utf-8')
def shared(f):
    script=read('service/'+f+'.mjs')
    assert not re.search(r'^import ',script,re.MULTILINE)
    return re.sub(r'^export ', '', script,flags=re.MULTILINE)
parts=['vendor/opencv.js','engine.js','volume.js','poly.js','seg.js','dome.js','correct.js','fill.js','cell-bend.js','mesh.js','containment.js','temporal.js','edge-ring.js','export.js','fig.js','threshold-worker.js','sam-metrics.js','l2-surface.js','l2-maps.js','l2-worker.js','worker.js','alignment-worker.js']
join=lambda parts:'\n;\n'.join(read(f) for f in parts)
js=join(parts)
ui='\n;\n'.join([shared('prompts'),shared('rubric-book'),shared('study-data'),join(['poly.js','export.js','app.js','inspection.js','threshold.js','surface3d.js','evidence.js','connection.js','outline.js','boundary.js','agent.js','rubric.js','alignment.js','study-storage.js','study-stats.js','study-model.js','study-chart.js','batch-pair.js','raw-batch.js','study.js','output-options.js','layers.js'])])
study=join(['export.js','study-stats.js','study-model.js','study-export.js'])
assert '</script' not in (js+ui+study).lower()
for data in [ui,join(parts[1:]),study]:
    subprocess.run([node,'--check'],input=data.encode('utf-8'),check=True)
page=read('page.html').replace('</style>',read('editor.css')+read('threshold.css')+read('surface3d.css')+read('agent.css')+read('rubric.css')+read('study.css')+read('raw-batch.css')+read('analysis.css')+read('layers.css')+'</style>')+read('editor.html')+read('agent.html')+read('rubric.html')+read('study.html')+read('raw-batch.html')+read('output-options.html')+read('layers.html')
ids=re.findall(r' id="([\w-]+)"',page)
assert len(ids)==len(set(ids))
page+='<script id="studyWorker" type="text/plain">'+study+'</script><script>'+ui+'</script><script id="engine" type="text/plain">'+js+'</script><pre hidden>OpenCV.js 4.10.0 via @techstark/opencv-js 4.10.0-release.1. Apache 2.0. OpenCV contributors. Unmodified library bundled for offline use.\n'+html.escape(read('vendor/LICENSE'))+'</pre></html>'
assert not any(x in page.replace('/home/web_user','') for x in ['/Users/', '/home/', 'wxid_'])
assert page.count("connect-src 'none'")==1
(out/'MGX-Auto-0.15.1.html').write_bytes(page.encode('utf-8'))
Path('service/app.html').write_bytes(page.replace("connect-src 'none'", "connect-src 'self'").encode("utf-8"))
(out/'MGX-Auto-0.15.1-试用说明.txt').write_bytes(read('guide.txt').replace('\n','\r\n').encode('utf-8-sig'))
