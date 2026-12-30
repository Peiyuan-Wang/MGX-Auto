const $=id=>document.getElementById(id),files=[null,null],clip=(x,a,b)=>Math.max(a,Math.min(b,x))
const tools={
 shape:'拖动白色控制点微调边界。拖动选区内部可以平移整个选区。',
 lasso:'按住鼠标沿 SAM 外缘画一圈，松开自动闭合。之后可拖动控制点。',
 erase:'涂抹突出的异常亮斑，再点「更新投影」。粉色表示待处理区域，原文件不会改变。',
 pan:'按住鼠标拖动图像。也可在任意工具下按住空格拖动。',
 inspect:'点细胞查看面积与亲子关系。橙色是双后代候选，紫红表示晚期需复核。',
 auto:'点击错分的细胞。程序会寻找内部细胞壁或合并弱边界。证据不足时请用描边吸附。',
 outline:'沿一个细胞的正确轮廓大致画一圈。程序会吸附附近亮壁，适合修正错分或补漏。',
 insert:'点一下封闭空白可补回一格。空白未闭合或有多格时，沿一个细胞画一圈。只添加空白部分，不覆盖邻格。',
 add:'按画出的轮廓直接分割，不吸附亮壁。适用于信号过弱的区域。',
 cut:'从一个细胞外侧画一笔，穿过要分开的细胞，在另一侧松开。',
 merge:'依次点击同一张图中相邻的两个细胞，合为一个。',
 delete:'点选误识别的细胞将其移除。删除后可以撤销。',
 assign:'在 0 h 图点选正确的母细胞。按 Esc 取消。'
}
let frames=[],phase='sam',active=0,tool='shape',worker,urls=[],job=null,gesture=null,mergePick=null,hideLines=false,space=false
let scene=null,configuration='',hist=[],future=[],samHist=[],samFuture=[],chosen={},pending=null,hover=null,focus=-1,slowTimer
const tname=i=>i?'24 h':frames.length===1?'单期':'0 h'
function tell(text='',error=false){
 if($('editor').hidden){$($('result').hidden?'err':'warn').textContent=text;return}
 $('message').textContent=text;$('message').style.color=error?'#aa441a':'#08735f'
}
function dispose(){
 layerUI.clear()
 worker?.terminate();worker=null;for(let u of urls)URL.revokeObjectURL(u);urls=[]
}
function finish(){
 clearTimeout(slowTimer);job=null;$('wait').close();$('progress').value=0
}
function request(cmd,args={}){
 if(job)throw Error('当前任务正在计算。')
 if(!worker){
  const url=URL.createObjectURL(new Blob([$('engine').textContent],{type:'text/javascript'}))
  worker=new Worker(url);URL.revokeObjectURL(url)
  worker.onerror=e=>{job?.reject(Error(e.message||'本地计算中断，请重新打开网页。'));finish();worker.terminate();worker=null}
  worker.onmessage=({data:d})=>{
   if(!job)return
   if('progress' in d){$('progress').value=d.progress;$('status').textContent=d.text;return}
   if(d.error)job.reject(Error(d.error));else job.resolve(d.answer)
   finish()
  }
 }
 $('status').textContent='正在处理…';$('cancel').hidden=cmd!=='prepare'
 if(cmd.startsWith('threshold')||cmd.startsWith('layer')&&cmd!=='layerBuild'||$('review').open||cmd==='previews'||cmd==='evidence'){}
 else if(cmd==='edit')slowTimer=setTimeout(()=>{if(job)$('wait').showModal()},450)
 else $('wait').showModal()
 return new Promise((resolve,reject)=>{job={resolve,reject};worker.postMessage({cmd,...args})})
}
$('wait').oncancel=e=>e.preventDefault()
$('cancel').onclick=()=>{if(job)job.reject(Error('已取消。'));finish();dispose()}
async function attempt(fn){
 if(job)return
 try{await fn()}catch(e){tell(e.message||'无法完成当前操作。',true);if(e.message?.includes('标定'))$('settings').open=true}
}
let analysisMode='pair',customName=false
const sampleTitle=()=>$('sampleName').value.trim()||files[0]?.name.replace(/\.[^.]+$/,'').slice(0,60)||'样本'
const safeTitle=()=>sampleTitle().replace(/[\\/:*?"<>|\x00-\x1f]/g,'_')
$('sampleName').oninput=()=>{customName=!!$('sampleName').value.trim()}
function pickerState(){
 const pair=analysisMode==='pair'
 $('run').disabled=!files[0]||pair&&!files[1]
 $('reset').hidden=!files.some(Boolean)
 $('lateDrop').hidden=!pair
 $('firstTitle').textContent=pair?'0 h　初始图像':'样本原图'
 $('pairMode').setAttribute('aria-pressed',String(pair))
 $('singleMode').setAttribute('aria-pressed',String(!pair))
 $('modeHint').textContent=pair?'比较同一样本的 0 h 和 24 h 图像，检查细胞分割与亲子关联，计算分裂与生长。':'选择一份原图，确认 SAM 选区和细胞分割，测量选区、穹顶和细胞面积。'
 outputOptions.summary()
}
function setAnalysisMode(mode){
 analysisMode=mode;pickerState()
}
$('pairMode').onclick=()=>setAnalysisMode('pair')
$('singleMode').onclick=()=>setAnalysisMode('single')
function load(i,file){
 if(job)return
 tell()
 if(file&&!/\.(czi|tiff?)$/i.test(file.name)){file=null;tell('请选择 CZI 或 TIFF 原图。',true)}
 files[i]=file
 $('n'+i).textContent=file?.name||'＋ 选择文件或拖到这里'
 $('s'+i).textContent=file?(file.size/1048576).toFixed(1)+' MB　·　点击更换':i?'计算亲子关系和不对称性时需要':'CZI / 多页 TIFF'
 if(!i&&(!customName||!file)){
  customName=false;$('sampleName').value=file?.name.replace(/\.[^.]+$/,'').slice(0,60)||''
 }
 pickerState()
}
for(let i of [0,1]){
 let el=$('f'+i),box=el.parentElement
 el.onchange=()=>{if(el.files.length)load(i,el.files[0]);el.value=''}
 box.ondragover=e=>{e.preventDefault();box.classList.add('over')}
 box.ondragleave=()=>box.classList.remove('over')
 box.ondrop=e=>{e.preventDefault();box.classList.remove('over');if(e.dataTransfer.files.length===1)load(i,e.dataTransfer.files[0]);else tell('每个时间点请拖入一份原图。',true)}
}
$('reset').onclick=()=>{load(0,null);load(1,null);for(let id of ['xy','z','radius'])$(id).value='';$('order').value='auto'}
$('run').onclick=()=>attempt(async()=>{
 const opt={order:$('order').value}
 for(let id of ['xy','z','radius']){if(!$(id).checkValidity()){$('settings').open=true;$(id).reportValidity();return}opt[id]=Number($(id).value)}
 tell();dispose()
 if(typeof OffscreenCanvas==='undefined'||typeof CompressionStream==='undefined')throw Error('请用新版本桌面 Chrome 或 Edge 打开网页。')
 const result=await request('prepare',{files:analysisMode==='pair'?files:[files[0]],opt,candidate:rawBatch.candidate()})
 frames=result.frames.map((f,i)=>({...f,i,proposal:f.poly,localNoise:null,denoise:true,paint:[],appliedOrder:f.order,appliedThreshold:f.thresholdScale,z:1}))
 for(const f of frames)f.applied=noiseKey(f)
 scene=null;configuration='';hist=[];future=[];samHist=[];samFuture=[];active=0;focus=-1
 $('acceptLinks').checked=true
 freshReviews();mount();showStage('sam');tell('拖动白点调整边界，或直接确认。需要去噪时先涂抹，再更新投影。')
})
function mount(){
 mountAlignment()
 $('panes').replaceChildren()
 for(const f of frames){
  const pane=document.createElement('div')
  pane.className='pane'
  pane.innerHTML='<canvas id="view'+f.i+'"></canvas><div class="panelhead"><span></span><button>单图</button></div><div class="scale"><span></span><b></b></div>'
  $('panes').append(pane)
  f.pane=pane;f.canvas=pane.querySelector('canvas');f.head=pane.querySelector('.panelhead span')
  f.head.title=files[f.i].name
  f.head.style.pointerEvents='auto';f.head.style.cursor='pointer'
  f.head.onclick=()=>{active=f.i;sync();redraw()}
  f.scale=pane.querySelector('.scale')
  f.toggle=pane.querySelector('button');f.toggle.hidden=frames.length===1
  f.toggle.onclick=()=>{active=f.i;setFocus(focus===f.i?-1:f.i)}
  bind(f);imageLayer(f)
 }
}
function setFocus(i){focus=i;for(let f of frames){f.pane.hidden=i>=0&&f.i!==i;f.toggle.textContent=i===f.i?'双图':'单图'}sync();requestAnimationFrame(redraw)}
function showStage(stage,fit=true,switching=false){
 if(!switching&&phase!==stage)invalidateReviews()
 phase=stage;chosen={};pending=null;gesture=null;mergePick=null;hover=null
 $('editor').hidden=false;$('home').hidden=true
 const sam=stage==='sam',pair=frames.length===2
 document.querySelector('[data-tool="inspect"]').textContent=pair?'查看关联':'查看细胞'
 tools.inspect=pair?'点细胞查看面积与亲子关系。橙色是双后代候选，紫红表示晚期需复核。':'点选细胞查看面积。按住 H 暂时隐藏轮廓。'
 $('samTools').hidden=!sam;$('cellTools').hidden=sam;$('showIDs').hidden=$('showSam').hidden=$('showGaps').hidden=$('showChecks').hidden=sam
 $('uncertain').checked=$('samOutline').checked=true;showRaw=false;checkCursor={}
 $('lineage').hidden=!pair;$('cellTitle').textContent=pair?'确认分割与分裂':'确认细胞分割'
 $('steps').textContent=sam?'01　SAM 选区　 /　02　细胞复核':'01　选区已确认　 /　02　细胞复核'
 $('back').textContent=sam?'换原图':'返回选区'
 $('lines').checked=true
 setFocus(-1);mode(sam?'shape':'inspect')
 if(fit)for(let f of frames)fitView(f,false)
 tell('');sync();redraw();window.scrollTo(0,0)
 if(!switching&&canSend()&&!(sam&&layerUI.isInner()))queueMicrotask(openReview)
}
function resetHome(){
 outputOptions.reset(analysisMode)
 studyUI.setResult(null)
 freshReviews()
 dispose();$('protocol').value='';scene=null;frames=[];hist=[];future=[];samHist=[];samFuture=[];$('panes').replaceChildren()
 $('editor').hidden=true;$('home').hidden=false;$('pick').hidden=false;$('result').hidden=true;$('reset').click()
}
$('fresh').onclick=()=>{if(layerUI.canLeave())resetHome()};$('resume').onclick=()=>showStage('cells',false)
$('back').onclick=()=>{
 if(phase==='sam'){if(layerUI.canLeave(true))resetHome()}
 else showStage('sam')
}
function mode(name){
 tool=name;mergePick=null;tell()
 document.querySelectorAll('[data-tool]').forEach(el=>el.classList.toggle('on',el.dataset.tool===name))
 $('tip').textContent=tools[name];$('brushPanel').hidden=name!=='erase'
 for(const f of frames)f.canvas.style.cursor=name==='pan'?'grab':name==='shape'?'move':'crosshair'
 sync();redraw()
}
document.querySelectorAll('[data-tool]').forEach(el=>el.onclick=()=>mode(el.dataset.tool))
function noiseKey(f){if(f.layer==='L2')return JSON.stringify(f.l2Settings);return JSON.stringify([f.order,f.thresholdScale??1,f.denoise,f.paint,f.localNoise])}
function configKey(){return JSON.stringify(frames.map(f=>[f.poly,f.applied]))}
function noiseMask(f){
 let c=document.createElement('canvas');c.width=f.W;c.height=f.H
 let a=c.getContext('2d')
 for(let s of f.paint)paint(a,s.path,s.r,'#fff')
 const b=a.getImageData(0,0,f.W,f.H).data,mask=new Uint8Array(f.W*f.H)
 for(let i=0;i<mask.length;i++)mask[i]=+(b[i*4+3]>=128)
 return mask
}
async function applyNoise(f){
 if(f.layer==='L2'||f.applied===noiseKey(f))return
 const newDirection=f.appliedOrder!==f.order||f.appliedThreshold!==f.thresholdScale
 let res=await request('reproject',{i:f.i,order:f.order,thresholdScale:f.thresholdScale,newDirection,erase:f.paint.length?noiseMask(f):null,denoise:f.denoise,localNoise:f.localNoise,poly:f.poly})
 installProjection(f,res)
 sync();redraw();tell(tname(f.i)+' 投影已更新。勾选「显示修复区域」可以查看处理位置。')
}
function installProjection(f,res){
 invalidateReviews();layerUI.detach()
 f.thresholdScale=f.appliedThreshold=res.thresholdScale
 f.surfaceInfo=res.surfaceInfo
 f.orientation=res.orientation;f.reverse=res.reverse;f.appliedOrder=f.order
 if(res.originalSignal){f.originalSignal=res.originalSignal;f.originalImage=null}
 f.ht=res.ht;f.domeInfo=res.domeInfo;f.proposal=res.poly
 f.signal=res.signal;f.removed=res.removed;f.applied=noiseKey(f)
 imageLayer(f)
}
$('project').onclick=()=>attempt(()=>applyNoise(frames[active]))
function samState(f){return {i:f.i,poly:f.poly,order:f.order,thresholdScale:f.thresholdScale,denoise:f.denoise,paint:f.paint,localNoise:f.localNoise,polyLocked:f.polyLocked,noiseLocked:f.noiseLocked}}
function recordSAM(f,change,before=samState(f),assisted=false){
 if(!assisted){
  if(change.poly)change.polyLocked=change.poly!==f.proposal
  if('denoise' in change)change.noiseLocked=true
 }
 invalidateReviews(assisted?'':tname(f.i)+('thresholdScale' in change?' 调整局部阈值至 '+change.thresholdScale+'×':change.poly?' 人工调整 SAM':' 人工调整去噪'))
 samHist.push(before);if(samHist.length>60)samHist.shift()
 samFuture=[];Object.assign(f,change);sync();redraw()
}
$('denoise').onchange=()=>recordSAM(frames[active],{denoise:$('denoise').checked,localNoise:null})
$('resetPatch').onclick=()=>recordSAM(frames[active],{localNoise:null,noiseLocked:true})
$('clearBrush').onclick=()=>recordSAM(frames[active],{paint:[]})
$('restoreSAM').onclick=()=>recordSAM(frames[active],{poly:frames[active].proposal})
$('brush').oninput=()=>{$('diam').textContent=$('brush').value;redraw()};$('brush').oninput()
function limitPoint(f,[x,y]){return [clip(x,2,f.W-3),clip(y,2,f.H-3)]}
function resizePoly(a){
 const f=frames[active],{cx,cy}=boundsOf(f.poly)
 const poly=f.poly.map(([x,y])=>limitPoint(f,[cx+(x-cx)*a,cy+(y-cy)*a]))
 if(validPoly(poly))recordSAM(f,{poly})
}
$('expand').onclick=()=>resizePoly(1.05);$('shrink').onclick=()=>resizePoly(1/1.05)
function record(s){invalidateReviews();hist.push(scene);if(hist.length>15)hist.shift();future=[];scene=s;pending=null;sync();redraw()}
function undo(forward){
 if(job||gesture)return
 let sam=phase==='sam',a=sam?samHist:hist,b=sam?samFuture:future
 if(forward)[a,b]=[b,a]
 if(!a.length)return
 invalidateReviews((forward?'重做':'撤销')+(sam?'表面调整':'细胞或关联调整'))
 const old=a.pop()
 if(sam){
  const f=frames[old.i];b.push(samState(f));active=f.i;Object.assign(f,old)
  if(focus>=0)setFocus(active)
  if(f.appliedOrder!==f.order||f.appliedThreshold!==f.thresholdScale)attempt(async()=>{await applyNoise(f);fitView(f,false);redraw()})
 }else{
  const keep=scene.cells===old.cells&&chosen.late
  b.push(scene);scene=old;chosen={};pending=null
  if(keep)selectCell(1,keep)
  if(tool==='assign')mode('inspect')
 }
 mergePick=null
 sync();redraw();tell(sam&&frames[active].applied!==noiseKey(frames[active])?'去噪设置已变，点击更新投影查看。':forward?'已重做。':'已撤销。')
}
$('undo').onclick=()=>undo(false);$('redo').onclick=()=>undo(true)
async function analyze(retrack=false){
 if(!retrack){
  if(scene&&(configuration!==configKey()||frames.some(f=>f.applied!==noiseKey(f)))&&!confirm('选区或投影已变。重新分割会替换上一轮分割和亲子修改，继续吗？'))return
  for(let f of frames)await applyNoise(f)
  if(layerUI.isInner()&&!layerUI.checkCoverage())return
  if(orientationWarnings().length&&!confirm(orientationWarnings().join('\n')+'\n请核对表面方向与选区。仍按当前投影继续分割吗？'))return
  if(scene&&configuration===configKey()){showStage('cells');return}
 }
 const result=await request('segment',{layer:layerUI.name(),frames:frames.map(f=>({poly:f.poly,labels:retrack?scene.cells[f.i].labels:null}))})
 const next={...result,dirty:false,overrides:retrack?scene.overrides:{},edits:retrack?scene.edits:[0,0],agentLinks:retrack?scene.agentLinks:{},locked:retrack?scene.locked:[[],[]],protectedGaps:retrack?scene.protectedGaps:[[],[]]}
 if(reviewLog.length)auditNote(retrack?'更新追踪':'确认 SAM 并分割',null,result.cells.map((v,i)=>tname(i)+' '+v.cells.length+' 格').join(' / '))
 if(retrack)next.cells.forEach((g,i)=>carryChecks(scene.cells[i],g,i))
 if(retrack)record(next)
 else {scene=next;configuration=configKey();hist=[];future=[]}
 showStage('cells',!retrack)
 tell(scene.meta.poor?'整体配准较弱。请核查原图，必要时逐个指定亲子关联。':frames.length===2?'核对自动关联，改错或解除后即可导出。改动分割后请更新追踪。':'点选细胞查看面积，或用左侧工具修正分割。',!!scene.meta.poor)
}
$('track').onclick=()=>attempt(()=>analyze(true))
// Single and queued runs use the same mesh audit, link state and export schema.
function exportPayload(views,state,reviewLog=[],protocol=''){
 const {cells,links,meta,conflicts,overrides,agentLinks,edits}=state
 return {layer:views[0].layer||'L1',frames:views.map((f,i)=>({poly:f.poly,customOutline:!hasAutoOutline(f),inferred:inferredFlags(f),
  labels:cells[i].labels,...auditCells(cells[i]),eraseCount:f.paint.length,localNoise:f.localNoise,edits:edits[i]})),
  conflicts,links,meta,overrides,agentLinks,reviewLog,protocol}
}
$('next').onclick=()=>attempt(async()=>{
 if(drafts().length&&!confirm('有未应用的 Agent 草稿。本次继续将按编辑器中当前结果计算，不包含这些草稿。继续吗？'))return
 if(phase==='sam')return analyze()
 if(scene.dirty)return analyze(true)
 const result=await request('save',{...exportPayload(frames,scene,reviewLog,$('protocol').value.trim()),growthMode:growthMode(),sampleName:sampleTitle(),outputs:await outputOptions.files(analysisMode)})
 for(const url of urls)URL.revokeObjectURL(url)
 urls=[URL.createObjectURL(result.archive),URL.createObjectURL(result.preview)]
 $('download').href=urls[0];$('download').download=safeTitle()+(layerUI.isInner()?'-L2':'')+'-MGX-Auto-0.15.1.zip'
 $('preview').src=$('full').href=urls[1]
 $('resultTitle').textContent=sampleTitle()+' · '+layerUI.name()+' 分析完成'
 layerUI.result(result.study)
 $('pairLegend').hidden=!result.late
 $('samSummary').innerHTML=samTable(result.study.sam)
 $('stats').textContent=(result.late?'0 h 共 ':'共 ')+result.early+' 个细胞'+(result.late?'，24 h 共 '+result.late+' 个（纳入 '+result.included+' 个）。已关联 '+result.linked+' 个晚期细胞，双后代候选 '+result.div+' 组。':'。')
 $('stats').textContent+=' 平均细胞面积 '+result.means.map((v,i)=>(result.late?tname(i)+' ':'')+v.toFixed(2)+' µm²').join('，')+'。'+(result.rate!=null?'细胞分裂比例 '+(result.rate*100).toFixed(2)+'%（asy / parents）。':'')
 if(result.late){
  const {growth,meanRgr,edges}=result.study
  if(edges.length)$('stats').textContent+=' 外圈疑似漏选姐妹细胞 '+edges.length+' 格已排除。'
  $('stats').textContent+=growth.length?' 生长速率 '+(meanRgr*100).toFixed(4)+' %/h（'+growth.length+' 个母细胞，'+(result.study.growthMode==='all'?'全部保留关联':'仅逐组确认')+'）。':result.linked?' 逐组确认模式下没有完整确认的关联。可返回复核，勾选「导出时确认全部当前关联」。':' 暂无可计入的对应关系，请核对配准、手动指定母细胞或检查边缘排除记录。'
 }
 $('warn').textContent=scene.meta.poor?'整体配准较弱，请核查手动关联。':result.late?'有 '+result.flagged+' 个晚期细胞需核查。':''
 $('warn').textContent+=' 分割待查 '+scene.cells.reduce((n,g)=>n+g.cells.filter(c=>c.flags.length).length,0)+' 格。'
 $('editor').hidden=true;$('home').hidden=false;$('result').hidden=false;$('pick').hidden=true
 $('download').click();window.scrollTo(0,0)
 studyUI.setResult(result.study||null)
 rawBatch.record(result)
})
function parentOf(id){return Object.hasOwn(scene.overrides,id)?scene.overrides[id]:Object.hasOwn(scene.agentLinks,id)?scene.agentLinks[id]:scene.links[id-1]?.parent}
function familyMap(){
 const map=new Map()
 if(!scene||scene.dirty)return map
 for(const l of scene.links){
  const p=parentOf(l.id)
  if(!p)continue
  if(!map.has(p))map.set(p,[])
  map.get(p).push(l.id)
 }
 return map
}
function selectCell(i,id,center=false){
 if(!id)return
 const early=i?parentOf(id):id,kids=familyMap().get(early)||[]
 chosen={early,late:i?id:kids[0],i,id}
 if(center){
  for(let f of frames){
   const cell=scene.cells[f.i].cells[(f.i?chosen.late:early)-1]
   if(!cell)continue
   const {cx,cy}=boundsOf(cell.xy);f.cx=cx;f.cy=cy;f.z=Math.min(f.canvas.clientWidth,f.canvas.clientHeight)*f.s/36
  }
 }
 const r=scene.cells[i].cells[id-1]
 tell(tname(i)+'  ·  #'+id+'　面积 '+r.area.toFixed(2)+' µm²'+(r.flags?.length?'　请核查'+r.flags.join('、'):''))
 sync();redraw()
}
function groupStep(delta){
 const list=[...familyMap()].filter(([,ids])=>ids.length===2).map(([id])=>id).sort((a,b)=>a-b)
 if(!list.length)return
 let pos=list.indexOf(chosen.early)
 if(pos<0)pos=delta>0?-1:0
 mode('inspect');setFocus(-1);selectCell(0,list[(pos+delta+list.length)%list.length],true)
}
$('prevGroup').onclick=()=>groupStep(-1);$('nextGroup').onclick=()=>groupStep(1)
function changeLinks(values){
 const agentLinks={...scene.agentLinks}
 for(const id of Object.keys(values))delete agentLinks[id]
 if(reviewLog.length)auditNote('人工指定亲子关系',null,JSON.stringify(values))
 record({...scene,agentLinks,overrides:{...scene.overrides,...values}})
 mode('inspect')
 if(chosen.late)selectCell(1,chosen.late)
 tell('关联已更新　'+$('growthLive').textContent.replace('\n',' · ')+'。可撤销。')
}
$('approve').onclick=()=>changeLinks(Object.fromEntries((familyMap().get(chosen.early)||[]).map(id=>[id,chosen.early])))
$('unlink').onclick=()=>changeLinks({[chosen.late]:null})
$('assign').onclick=()=>{setFocus(-1);mode('assign')}
function growthMode(){return $('acceptLinks').checked?'all':'manual'}
$('acceptLinks').onchange=()=>sync()
// Reuse the final summary on small, detached rows. Keep scene.links, manual
// overrides and the Agent audit trail untouched even when switching modes.
function previewGrowth(){
 const panel=$('growthReview')
 panel.hidden=frames.length!==2
 if(panel.hidden)return
 const live=$('growthLive'),hint=$('growthHint')
 if(scene.dirty){
  live.textContent='等待更新追踪'
  hint.textContent='分割已更改，更新追踪后再计算。'
  return
 }
 const data={growthMode:growthMode(),rim:new Set(scene.rim),
  early:scene.cells[0].cells.map(({id,area})=>({id,area})),
  late:scene.cells[1].cells.map(({id,area})=>({id,area,parent:parentOf(id),manual:Object.hasOwn(scene.overrides,id),reasons:[]}))}
 summarize(data)
 const n=data.growth.length
 live.textContent=n?'RGR '+(data.meanRgr*100).toFixed(4)+' %/h\n'+n+' 个母细胞':'RGR 暂无有效关联'
 hint.textContent=!data.linked?'请检查配准或手动指定母细胞。':data.growthMode==='all'?
  '修正或解除错配即可。其余关联均计入，含保留的待查项。':'仅计所有后代都逐一确认或指定的母细胞。'
 if(data.excluded.length)hint.textContent+=' 外圈排除 '+data.excluded.length+' 格。'
}
function sync(){
 if(!frames.length)return
 const sam=phase==='sam',f=frames[active]
 layerUI.sync(f,sam)
 $('angleToggle').hidden=frames.length!==2||focus===1
 $('anglePanel').hidden=$('angleToggle').hidden||$('angleToggle').getAttribute('aria-expanded')!=='true'
 $('undo').disabled=!(sam?samHist:hist).length;$('redo').disabled=!(sam?samFuture:future).length
 for(const g of frames){
  g.pane.classList.toggle('active',g.i===active)
  g.head.textContent=(g.layer==='L2'?'L2 · ':'')+(frames.length===1?'单期':tname(g.i))+'　'+(sam?'选区等效半径 '+(Math.sqrt(polyArea(g.poly)/Math.PI)*g.s).toFixed(1)+' µm':scene.cells[g.i].cells.length+' 个细胞')
 }
 $('next').textContent=sam?'确认选区，开始分割':scene.dirty?'更新追踪，继续复核':'确认并下载结果'
 if(sam){
  syncOrientation(f)
  syncThreshold(f)
  $('profileInfo').textContent=f.layer==='L2'?'选区从 L1 复制，可单独修改。侧面视图中可调整界面。':profileSummary(f)
  const inferred=inferredFlags(f).filter(Boolean).length
  $('inspectInferred').hidden=!inferred
  $('inspectInferred').textContent='核对 '+inferred+' 个橙色推算点'
  $('which').textContent=tname(active);$('denoise').checked=f.denoise
  $('project').disabled=noiseKey(f)===f.applied;$('clearBrush').disabled=!f.paint.length
  $('resetPatch').hidden=!f.localNoise
  $('noiseInfo').textContent=(f.localNoise?'已调整 1 处局部去噪　':'')+f.paint.length+' 笔涂抹　'+($('project').disabled?'已应用':'未更新，确认时会应用')
  $('key').textContent=layerUI.isInner()?'青色 SAM 边界　橙色 界面待查　紫色 无有效投影':'青色 SAM 边界　橙点 待核对　粉色 涂抹　黄色 修复'
  return
 }
 const pair=frames.length===2
 previewGrowth();syncChecks(scene.cells[active]);syncPairReview()
 $('numbers').textContent=scene.cells.map((g,i)=>tname(i)+' 已修改 '+scene.edits[i]+' 次').join(' · ')
 $('key').textContent=scene.dirty?'分割已修改　黄色为最近改动':pair?'橙色  双后代　紫红  关联待查　黄色  当前选择':'青色  细胞边界　黄色  当前选择'
 $('key').textContent='白虚线 SAM　红色 ! 分割待查　'+$('key').textContent
 if(!pair)return
 const map=familyMap(),n=[...map.values()].filter(a=>a.length===2).length
 $('groups').textContent=scene.dirty?'待更新':n+' 组'
 $('prevGroup').disabled=$('nextGroup').disabled=!n
 $('recalc').hidden=!scene.dirty;$('linkedControls').hidden=scene.dirty
 if(scene.dirty)return
 const a=chosen.early,b=chosen.late,ids=map.get(a)||[]
 const box=$('family');box.replaceChildren()
 $('familyBtns').hidden=!b
 $('approve').disabled=!a;$('unlink').disabled=!a
 if(!chosen.id){box.textContent='点图中的细胞或「下一组」查看。';return}
 box.textContent=(a?'0 h #'+a:'无母细胞')+' → '+(ids.length?ids.length+' 个后代':'未关联')
 if(b){
  const row=scene.links[b-1]
  box.append(document.createElement('br'))
  for(let id of ids.length?ids:[b]){
   const btn=document.createElement('button');btn.textContent='24 h #'+id;btn.onclick=()=>selectCell(1,id)
   if(id!==b)btn.className='light'
   box.append(btn)
  }
  const note=Object.hasOwn(scene.overrides,b)?'已人工复核':Object.hasOwn(scene.agentLinks,b)?'已采纳 Agent 建议':row.reasons.join('、')||'自动关联'
  box.append(document.createElement('br'),document.createTextNode(note))
 }
}
async function edit(f,kind,points){
 const i=f.i,g=scene.cells[i]
 const change=await request('edit',{i,labels:g.labels,mode:kind,points,poly:f.poly})
 const prev=g.cells.length,now=change.cell.cells.length
 const next=withEdit(scene,i,change)
 const count=Object.keys(scene.overrides).length+Object.keys(scene.agentLinks).length-Object.keys(next.overrides).length-Object.keys(next.agentLinks).length
 if(reviewLog.length)auditNote('人工修改分割',null,tname(i)+' '+kind+' '+prev+' → '+now+' ，涉及新编号 '+change.affected.join(', '))
 chosen={};record(next)
 pending={i,ids:change.affected};redraw()
 tell(tname(i)+' 已更新局部分割，'+prev+' → '+now+' 个细胞。'+(count?'改动涉及 '+count+' 条已确认关系，请重新检查。':'如不满意可以撤销。'))
}
function imageLayer(f){
 let c=document.createElement('canvas');c.width=f.W;c.height=f.H
 let a=c.getContext('2d'),pix=a.createImageData(f.W,f.H),b=pix.data
 for(let i=0;i<f.signal.length;i++){b[4*i]=b[4*i+1]=b[4*i+2]=f.signal[i];b[4*i+3]=255}
 a.putImageData(pix,0,0);f.img=c
 if(f.originalSignal&&!f.originalImage){
  const raw=f.originalImage=document.createElement('canvas');raw.width=f.W;raw.height=f.H
  for(let i=0;i<f.originalSignal.length;i++)b[4*i]=b[4*i+1]=b[4*i+2]=f.originalSignal[i]
  raw.getContext('2d').putImageData(pix,0,0);delete f.originalSignal
 }
 let m=document.createElement('canvas');m.width=f.W;m.height=f.H;b.fill(0)
 if(f.removed)for(let i=0;i<f.removed.length;i++)if(f.removed[i]){b[4*i]=255;b[4*i+1]=196;b[4*i+2]=30;b[4*i+3]=170}
 m.getContext('2d').putImageData(pix,0,0);f.noise=m
}
function fitView(f,full){
 const box=rotatedBounds(f,full)
 f.cx=box.cx;f.cy=box.cy;f.z=Math.max(.05,Math.min(f.canvas.clientWidth/box.w,f.canvas.clientHeight/box.h)*(full?.97:phase==='sam'?.77:.83))
}
function zoom(f,scale,pt=[f.cx,f.cy]){
 const next=clip(f.z*scale,.05,40)
 f.cx=pt[0]+(f.cx-pt[0])*f.z/next;f.cy=pt[1]+(f.cy-pt[1])*f.z/next;f.z=next
}
function path(a,pts,closed=false){
 a.beginPath();for(let p of pts)a.lineTo(p[0],p[1])
 if(closed)a.closePath()
}
function paint(a,pts,r,color){
 if(!pts.length)return
 a.lineWidth=2*r;a.strokeStyle=color;a.lineCap='round';a.lineJoin='round'
 path(a,pts);if(pts.length===1)a.lineTo(pts[0][0]+.001,pts[0][1]);a.stroke()
}
function spot(a,pt,r,color,edge){
 a.beginPath();a.arc(...pt,r,0,Math.PI*2);a.fillStyle=color;a.fill()
 if(edge){a.strokeStyle=edge;a.stroke()}
}
function draw(f){
 const c=f.canvas,w=c.clientWidth,h=c.clientHeight,z=f.z,d=Math.min(devicePixelRatio,2),i=f.i
 if(!w||!h||!z||!f.img)return
 if(c.width!==Math.round(w*d)||c.height!==Math.round(h*d)){c.width=Math.round(w*d);c.height=Math.round(h*d)}
 const a=c.getContext('2d')
 a.setTransform(1,0,0,1,0,0);a.clearRect(0,0,c.width,c.height)
 a.setTransform(z*d,0,0,z*d,w*d/2,h*d/2)
 a.rotate(f.viewAngle||0);a.translate(-f.cx,-f.cy)
 a.filter='contrast('+$('contrast').value+'%)';a.drawImage(showRaw&&phase==='sam'&&f.originalImage?f.originalImage:f.img,-.5,-.5);a.filter='none'
 if(f.layer==='L2'&&!hideLines&&$('layerConfidence').checked)layerUI.paintConfidence(a,f)
 let units=10
 while(units*z/f.s>w*.34)units/=2
 f.scale.firstChild.textContent=units+' µm';f.scale.lastChild.style.width=(units*z/f.s)+'px'
 a.lineJoin='round';a.lineCap='round'
 const show=$('lines').checked&&!hideLines
 if(phase==='sam'){
  if(show){
   path(a,f.poly,true);a.rect(-1,-1,f.W+2,f.H+2);a.fillStyle='rgba(0,16,21,.50)';a.fill('evenodd')
   path(a,f.poly,true);a.lineWidth=2/z;a.strokeStyle='#22ffe1';a.stroke()
   if(tool==='shape'){
    a.lineWidth=1.4/z
    const gaps=inferredFlags(f)
    f.poly.forEach((p,k)=>spot(a,p,4.4/z,gaps?.[k]?'#ffac3c':'#fff',gaps?.[k]?'#6a3111':'#006f60'))
   }
  }
  if(!hideLines){
   if($('noiseLayer').checked)a.drawImage(f.noise,-.5,-.5)
   if($('noiseLayer').checked||f.applied!==noiseKey(f))for(const s of f.paint)paint(a,s.path,s.r,'#ff4b95a0')
   if(tool==='erase'&&hover?.i===i)spot(a,hover.pt,+$('brush').value/(2*f.s),'#ff61994a','#fff')
  }
 }else if(show){
  const fam=familyMap(),chosenKids=fam.get(chosen.early)||[]
  const xy=scene.cells[i].cells
  const highlights=[],normal=[]
  for(let r of xy){
   let id=r.id,sel=chosen.conflict?(i?id===chosen.conflict.late:[chosen.conflict.a,chosen.conflict.b].includes(id)):chosen.id&&(i?chosenKids.includes(id)||chosen.late===id:chosen.early===id)
   let hi=sel||mergePick?.i===i&&mergePick.id===id||pending?.i===i&&pending.ids.includes(id)
   const n=fam.get(i?parentOf(id):id)?.length
   const flag=i&&!scene.dirty&&!Object.hasOwn(scene.overrides,id)&&scene.links[id-1]?.reasons.length
   const color=hi?'#ffed4a':flag?'#ff57a4':n===2?'#ffab35':'#22eed2'
   ;(hi?highlights:normal).push([r,color])
  }
  for(let [list,hi] of [[normal,false],[highlights,true]])for(let [r,color] of list){
   path(a,r.xy,true);a.lineWidth=(hi?2.6:1.2)/z;a.strokeStyle=color
   if(hi){a.fillStyle=color+'57';a.fill()}
   a.stroke()
   if($('ids').checked||hi){
    const x=(f.W-1)/2+r.center[0]/f.s,y=(f.H-1)/2-r.center[1]/f.s
    a.font='bold '+(hi?13:10)/z+'px Arial';a.textAlign='center';a.textBaseline='middle'
    a.save();a.translate(x,y);a.rotate(-(f.viewAngle||0))
    a.lineWidth=2.4/z;a.strokeStyle='#001919';a.fillStyle='#fff';a.strokeText(r.id,0,0);a.fillText(r.id,0,0)
    a.restore()
   }
  }
  if($('uncertain').checked)for(const r of xy)if(r.flags.length){
   const x=(f.W-1)/2+r.center[0]/f.s,y=(f.H-1)/2-r.center[1]/f.s
   const shift=($('ids').checked||highlights.some(([c])=>c===r))?12/z:0
   path(a,r.xy,true);a.fillStyle='#ff344b3b';a.fill()
   a.lineWidth=1.1/z
   a.save();a.translate(x,y);a.rotate(-(f.viewAngle||0))
   spot(a,[shift,-shift],6.4/z,'#bb163a','#fff')
   a.textAlign='center';a.textBaseline='middle';a.font='bold '+10/z+'px Arial';a.fillStyle='white';a.fillText('!',shift,-shift+.5/z)
   a.restore()
  }
 }
 if(phase==='cells'&&!hideLines)drawChecks(a,f,z)
 if(gesture?.i===i&&gesture.path){
  if(gesture.tool==='erase')paint(a,gesture.path,gesture.r,'#ff5897a8')
  else paint(a,gesture.path,1.35/z,'#ffe65a')
 }
}
function redraw(){if(!$('editor').hidden)frames.forEach(draw)}
function eachView(fn){for(let f of frames)if(!f.pane.hidden)fn(f);redraw()}
$('fit').onclick=()=>eachView(f=>fitView(f,false))
$('fitAll').onclick=()=>eachView(f=>fitView(f,true))
$('zoomPlus').onclick=()=>eachView(f=>zoom(f,1.4))
$('zoomMinus').onclick=()=>eachView(f=>zoom(f,1/1.4))
for(let id of ['noiseLayer','lines','ids','contrast','samOutline','gapLayer','uncertain'])$(id).oninput=redraw
window.addEventListener('resize',redraw)
function point(f,e){
 const r=f.canvas.getBoundingClientRect()
 const [dx,dy]=viewDelta(f,(e.clientX-r.left-r.width/2)/f.z,(e.clientY-r.top-r.height/2)/f.z)
 return [dx+f.cx,dy+f.cy]
}
function hit(f,[x,y]){
 const gx=Math.round(x/2)*2,gy=Math.round(y/2)*2
 return gx>=0&&gx<f.W&&gy>=0&&gy<f.H?scene.cells[f.i].labels[gy*f.W+gx]:0
}
function resample(f,p){
 const line=p.concat([p[0]]),arc=[0]
 for(let j=1;j<line.length;j++)arc.push(arc[j-1]+Math.hypot(line[j][0]-line[j-1][0],line[j][1]-line[j-1][1]))
 let j=1;const count=clip(Math.ceil(arc.at(-1)*f.s/6),24,70)
 return Array.from({length:count},(_,k)=>{
  let d=arc.at(-1)*k/count
  while(j+1<line.length&&arc[j]<d)j++
  let t=(d-arc[j-1])/(arc[j]-arc[j-1]||1)
  return limitPoint(f,line[j].map((v,i)=>v*t+line[j-1][i]*(1-t)))
 })
}
function abandon(){
 if(!gesture)return
 const f=frames[gesture.i]
 if(gesture.before)f.poly=gesture.before.poly
 gesture=null;redraw()
}
function bind(f){
 const c=f.canvas,i=f.i
 c.oncontextmenu=e=>e.preventDefault()
 c.onwheel=e=>{e.preventDefault();if(!gesture){zoom(f,Math.exp(clip(-e.deltaY*.0025,-.46,.46)),point(f,e));draw(f)}}
 c.onpointerdown=e=>{
  if(job||gesture)return
  e.preventDefault();active=i;sync();tell()
  const pt=point(f,e),action=(e.button||space)?'pan':tool
  const g={i,tool:action,first:pt,px:e.clientX,py:e.clientY,cx:f.cx,cy:f.cy,id:e.pointerId}
  if(action==='shape'){
   const ds=f.poly.map(([x,y])=>Math.hypot(x-pt[0],y-pt[1]))
   g.handle=Math.min(...ds)*f.z<14?ds.indexOf(Math.min(...ds)):-1
   if(g.handle<0&&!hitCtx.isPointInPath(toPath(f.poly),...pt))g.tool='pan'
   else g.before=samState(f)
  }else if(['lasso','erase','outline','add','insert','cut'].includes(action)){
   g.path=[pt];g.r=+$('brush').value/(2*f.s)
  }
  gesture=g;c.setPointerCapture(e.pointerId);draw(f)
 }
 function move(e){
  const g=gesture,pt=point(f,e)
  hover={i,pt}
  if(!g||g.id!==e.pointerId||g.i!==i){if(tool==='erase')draw(f);return}
  const [dx,dy]=viewDelta(f,(e.clientX-g.px)/f.z,(e.clientY-g.py)/f.z)
  if(g.tool==='pan'){f.cx=g.cx-dx;f.cy=g.cy-dy}
  else if(g.tool==='shape'){
   const before=g.before.poly
   f.poly=before.map(([x,y],k)=>{
    if(g.handle<0)return limitPoint(f,[x+dx,y+dy])
    const dist=Math.min(Math.abs(k-g.handle),before.length-Math.abs(k-g.handle))
    const influence=Math.exp(-dist*dist/2.45)
    return limitPoint(f,[x+dx*influence,y+dy*influence])
   })
  }else if(g.path&&Math.hypot(g.path.at(-1)[0]-pt[0],g.path.at(-1)[1]-pt[1])>.35)g.path.push(pt)
  draw(f)
 }
 c.onpointermove=move
 c.onpointerleave=()=>{hover=null;if(tool==='erase')draw(f)}
 c.onpointercancel=abandon
 c.onpointerup=e=>{
  const g=gesture
  if(!g||g.id!==e.pointerId||g.i!==i)return
  move(e);gesture=null
  if(c.hasPointerCapture(e.pointerId))c.releasePointerCapture(e.pointerId)
  draw(f)
  const kind=g.tool,pt=g.first
  if(kind==='pan')return
  if(kind==='shape'||kind==='lasso'){
   if(kind==='shape'&&Math.hypot(e.clientX-g.px,e.clientY-g.py)<2){f.poly=g.before.poly;draw(f);return}
   let poly=kind==='shape'?f.poly:resample(f,g.path)
   if(!validPoly(poly)||polyArea(poly)*f.s*f.s<120){
    if(g.before)f.poly=g.before.poly
    draw(f);return tell('选区过小或边界交叉。请沿 SAM 边缘画一圈。',true)
   }
   recordSAM(f,{poly},g.before||samState(f))
   if(kind==='lasso')mode('shape')
   return
  }
  if(kind==='erase'){recordSAM(f,{paint:[...f.paint,{path:g.path,r:g.r}]});tell('已标记涂抹范围。点击「更新投影」查看修复效果。');return}
  const id=visibleCell(f,pt)
  if(['auto','delete','merge'].includes(kind)){
   if(!id)return tell('请点击细胞内部。',true)
   if(hit(f,pt)!==id){
    const snap=nearestLabel(f,pt,id)
    if(!snap)return tell('请点在该细胞内部。',true)
    pt[0]=snap[0];pt[1]=snap[1]
   }
  }
  if(kind==='inspect'){
   pending=null
   if(!id){chosen={};sync();redraw();return}
   selectCell(i,id);return
  }
  if(kind==='assign'){
   if(i||!id||!chosen.late)return tell('请在 0 h 图中点选一个细胞。',true)
   return changeLinks({[chosen.late]:id})
  }
  if(kind==='merge'){
   if(!id)return tell('请点击细胞内部。',true)
   if(!mergePick||mergePick.i!==i){mergePick={i,id,pt};tell('已选 #'+id+'，请点相邻细胞。');redraw();return}
   g.path=[mergePick.pt,pt];mergePick=null;redraw()
  }
  attempt(()=>edit(f,kind,g.path||[pt]))
 }
}
function toPath(poly){let p=new Path2D();for(let q of poly)p.lineTo(...q);p.closePath();return p}
window.addEventListener('keydown',e=>{
 if($('editor').hidden||job||document.querySelector('dialog[open]')||e.target.tagName==='INPUT')return
 if(e.key==='Escape'){abandon();mode(phase==='sam'?'shape':'inspect')}
 if(e.code==='Space'){e.preventDefault();space=true}
 if(e.code==='KeyH'&&!e.metaKey&&!e.ctrlKey){hideLines=true;redraw()}
 if((e.ctrlKey||e.metaKey)&&e.code==='KeyZ'){e.preventDefault();undo(e.shiftKey)}
})
window.addEventListener('keyup',e=>{
 if(e.code==='Space')space=false
 if(e.code==='KeyH'){hideLines=false;redraw()}
})
window.addEventListener('blur',()=>{space=false;hideLines=false;abandon();redraw()})
