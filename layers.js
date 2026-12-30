// Each layer owns an editor session. Keep exact object identities for label
// buffers, undo stacks, review revisions and drafts when changing the view.
const layerUI=(()=>{
 let states={},baseKey=null
 const dialog=$('layerDialog'),freshSettings=()=>({depth:2.6,thickness:1.4,patches:[]})
 const isInner=()=>frames[0]?.layer==='L2'
 const name=()=>isInner()?'L2':'L1'
 const fmt=v=>Number.isFinite(v)?String(+v.toFixed(2)):'—'
 const percent=v=>fmt(100*v)+'%'
 const staleProjection=()=>frames.some(f=>f.applied!==noiseKey(f))
 const currentBase=()=>JSON.stringify(frames.map(f=>[f.poly,noiseKey(f)]))
 const summary=v=>'有效 '+percent(v.coverage)+' · 低置信 '+percent(v.lowConfidence)+' · 无投影 '+percent(1-v.coverage)
 function clear(){states={};baseKey=null}
 function canLeave(always=false){
  if(states.L2)return confirm('更换原图会清除 L1 和 L2 两层的未保存进度。已入库和已下载的结果保留，继续吗？')
  return !always||confirm('更换原图会清除当前复核进度，继续吗？')
 }
 function detach(){
  for(const f of frames)delete f.layers
 }
 function capture(){
  return {frames,phase,scene,configuration,hist,future,samHist,samFuture,active,focus,chosen,pending,reviewLog,revision,caseRows,currentCase,bendMode,accepted:$('acceptLinks').checked}
 }
 function layerData(f){
  return {ht:f.ht,signal:f.signal,poly:f.poly,offset:f.layer==='L2'?0:.9,confidence:f.confidence,info:f.info}
 }
 function pairViews(){
  const l1=states.L1?.frames,l2=states.L2?.frames
  if(!l1||!l2)return
  for(const [k,f] of l1.entries()){
   const g=l2[k]
   f.layers=g.layers={L1:layerData(f),L2:layerData(g)}
  }
 }
 function show(state,initial=false){
  frames=state.frames;scene=state.scene||null;configuration=state.configuration||''
  hist=state.hist||[];future=state.future||[];samHist=state.samHist||[];samFuture=state.samFuture||[]
  active=state.active??0;focus=state.focus??-1
  $('acceptLinks').checked=state.accepted??true
  $('evPics').replaceChildren();$('caseList').replaceChildren();$('largeEvidence').removeAttribute('src')
  $('consent').checked=false
  reviewLog=state.reviewLog||[];revision=state.revision??1;caseRows=state.caseRows||[]
  currentCase=state.currentCase||null;bendMode=state.bendMode||'auto'
  const stage=state.phase||'sam',angle=frames[0].viewAngle
  phase=stage
  if(initial)mount()
  else {
   $('panes').replaceChildren(...frames.map(f=>f.pane))
   if(frames.length===2)setViewRotation(+((angle||0)*180/Math.PI).toFixed(4),frames[0].viewMode||'manual')
  }
  showStage(stage,initial,true)
  if(!initial&&state.focus>=0)setFocus(state.focus)
  chosen=state.chosen||{};pending=state.pending||null
  sync();redraw()
  tell(isInner()?'L2 独立分析。橙色为低置信，紫色为无投影。请对照原始剖面后再确认。':'已切回 L1，原有选区与分割记录已保留。')
 }
 function createInner(f,payload){
  const {W,H,L,s,dz,reverse,orientation,i,order,alignment,thresholdScale}=f
  const poly=f.poly.map(p=>p.slice())
  const inner={W,H,L,s,dz,reverse,orientation,i,order,alignment,thresholdScale,layer:'L2',offset:0,
   ...payload,poly,proposal:poly,localNoise:null,denoise:false,paint:[],appliedOrder:order,appliedThreshold:thresholdScale,z:1}
  inner.applied=noiseKey(inner)
  return inner
 }
 async function switchTo(target,force=false){
  if(gesture||job||!frames.length)return false
  if(name()===target)return true
  const build=target==='L2'&&(!states.L2||baseKey!==currentBase()||force)
  if(build&&states.L2&&!confirm('重新提取将替换本次未保存的 L2 曲面、局部修正和分割。已入库的记录和下载文件保留。继续吗？'))return false
  if(target==='L2')for(const f of frames)await applyNoise(f)
  const previous=capture()
  if(build){
   const useLabels=scene&&configuration===configKey()
   const data=await request('layerBuild',{settings:freshSettings(),frames:frames.map(f=>({poly:f.poly,labels:useLabels?scene.cells[f.i].labels:null}))})
   states.L2={frames:data.frames.map((payload,i)=>createInner(frames[i],payload)),active}
   baseKey=currentBase()
  }else await request('layerSwitch',{layer:target})
  states[name()]=previous
  pairViews()
  studyUI.setResult(null)
  show(states[target],build)
  return true
 }
 function syncPanel(f,sam){
  const inner=isInner()
  $('layerOne').setAttribute('aria-pressed',String(!inner))
  $('layerTwo').setAttribute('aria-pressed',String(inner))
  $('layerTwo').title=states.L2?'切换到已有的 L2':'以当前 L1 曲面为起点，提取 L2'
  $('layerCompare').textContent=!inner&&!states.L2?'提取 L2 并对照':inner&&sam?'双层对照与投影':'查看双层对照'
  $('showConfidence').hidden=!inner
  $('rebuildL2').hidden=inner||!states.L2||!sam
  $('openReview').hidden=inner&&sam
  $('l1Orient').hidden=$('l1Noise').hidden=document.querySelector('[data-tool="erase"]').hidden=inner
  $('restoreSAM').textContent=inner?'恢复继承选区':'恢复自动选区'
  $('samInstructions').textContent=inner?'核查两层之间的界面和细胞壁。当前修改只作用于 L2。':'从顶点向外看，边缘尽量沿表面再次上抬前的最低处。两期可分别调整。'
  if(inner){
   pairViews()
   const info=coverage(f)
   $('layerNote').textContent=tname(f.i)+' · 中心 '+fmt(f.l2Settings.depth)+' µm · 厚 '+fmt(f.l2Settings.thickness)+' µm　'+summary(info)
  }else{
   if(states.L2&&(staleProjection()||baseKey!==currentBase()))detach()
   else pairViews()
   $('layerNote').textContent=states.L2?f.layers?'L2 已就绪。可切换查看，分别保存。':'L1 已修改。切入 L2 时可重新提取。':'核对 L1 后可提取 L2。两层独立分析。'
  }
 }
 function coverage(f){
  if(f._metrics?.poly===f.poly&&f._metrics.ht===f.ht)return f._metrics
  const mask=scanPoly(f,f.poly)
  let total=0,n=0,low=0
  for(let j=0;j<mask.length;j++)if(mask[j]){
   total++
   if(f.ht[j]<f.L-1){n++;if(f.confidence[j]<128)low++}
  }
  return f._metrics={poly:f.poly,ht:f.ht,coverage:n/Math.max(1,total),lowConfidence:low/Math.max(1,total)}
 }
 function checkCoverage(){
  const notes=frames.map(f=>{
   const v=coverage(f)
   if(!v.coverage)throw Error(tname(f.i)+' 无有效 L2 投影，不能分割。请检查原图层序与可见深度。')
   return tname(f.i)+'　'+summary(v)
  })
  if(scene&&configKey()===configuration)return true
  return confirm('请确认 L2 界面已核查。\n'+notes.join('\n')+'\n橙色区域证据较弱。分割后将标出低置信区域占至少 20% 的细胞，紫色区域没有有效投影。继续分割吗？')
 }
 const overlays=new WeakMap()
 function paintConfidence(a,f){
  let layer=overlays.get(f.confidence)
  if(!layer||layer.poly!==f.poly){
   const canvas=document.createElement('canvas')
   canvas.width=f.W;canvas.height=f.H
   const ctx=canvas.getContext('2d'),pixels=ctx.createImageData(f.W,f.H),b=pixels.data,mask=scanPoly(f,f.poly)
   for(let j=0;j<mask.length;j++)if(mask[j]&&f.confidence[j]<128){
    const k=j*4,missing=f.ht[j]>=f.L-1
    b[k]=missing?186:255;b[k+1]=missing?90:157;b[k+2]=missing?212:19;b[k+3]=missing?126:78
   }
   ctx.putImageData(pixels,0,0)
   layer={poly:f.poly,canvas};overlays.set(f.confidence,layer)
  }
  a.drawImage(layer.canvas,-.5,-.5)
 }
 function result(study){
  const inner=study.layer==='L2'
  $('otherLayer').textContent=inner?'返回 L1 分析':states.L2?'返回 L2 分析':'继续分析 L2'
  $('layerResult').hidden=!inner
  if(inner)$('layerResult').textContent=study.layerInfo.map((v,i)=>tname(i)+' · '+summary(v)).join('　/　')+'。低置信区保留复核后的分割，核查图的橙色区域需重点检查，紫色表示无投影。'
 }
 function install(f,payload){
  invalidateReviews('调整 L2 投影或局部界面')
  Object.assign(f,payload);f.applied=noiseKey(f)
  imageLayer(f);pairViews();sync();redraw()
 }
 async function correct(i,patch){
  if(!isInner()||phase!=='sam'||job)return false
  const f=frames[i],settings={...f.l2Settings,patches:[...f.l2Settings.patches,patch]}
  const payload=await request('layerCorrect',{i,settings,poly:f.poly})
  install(f,payload)
  return true
 }
 async function section(i,points){return request('layerSection',{i,points})}
 $('layerOne').onclick=()=>attempt(()=>switchTo('L1'))
 $('layerTwo').onclick=()=>attempt(()=>switchTo('L2'))
 $('rebuildL2').onclick=()=>attempt(()=>switchTo('L2',true))
 $('otherLayer').onclick=()=>attempt(async()=>{
  const target=isInner()?'L1':'L2'
  if(!await switchTo(target))return
  $('result').hidden=true
 })
 $('layerConfidence').onchange=redraw
 $('layerCompare').onclick=()=>attempt(async()=>{
  if(gesture)return
  if(!frames[active].layers&&!await switchTo('L2'))return
  compare()
 })
 // Preview on full-resolution original voxels. The worker keeps just the
 // newest uncommitted result, keyed by a token. Sliders coalesce while busy.
 const openLayerPreview=(()=>{
  let f,outer,inner,preview,options,cx,cy,zoom=1,drag,patching,hidden=false,hovering
  let serial=0,queued=null,waiting=false,timer,editable=false,applying=false
  const left=$('l1Canvas'),right=$('l2Canvas'),depth=$('layerDepth'),width=$('layerWidth')
  const radius=$('patchRadius'),delta=$('patchDelta'),apply=$('layerApply')
  function status(text,bad=false){
   $('layerLive').textContent=text
   $('layerLive').classList.toggle('problem',bad)
  }
  function raster(signal){
   const canvas=document.createElement('canvas')
   canvas.width=f.W;canvas.height=f.H
   const ctx=canvas.getContext('2d'),pixels=ctx.createImageData(f.W,f.H),b=pixels.data
   for(let j=0;j<signal.length;j++){
    const k=j*4
    b[k]=b[k+1]=b[k+2]=signal[j];b[k+3]=255
   }
   ctx.putImageData(pixels,0,0)
   return canvas
  }
  function render(){
   if(!dialog.open||!f)return
   for(const canvas of [left,right]){
    const d=Math.min(2,devicePixelRatio),w=canvas.clientWidth,h=canvas.clientHeight
    if(canvas.width!==Math.round(w*d)||canvas.height!==Math.round(h*d)){canvas.width=Math.round(w*d);canvas.height=Math.round(h*d)}
    const ctx=canvas.getContext('2d'),l2=canvas===right
    ctx.resetTransform();ctx.clearRect(0,0,canvas.width,canvas.height)
    ctx.setTransform(d*zoom,0,0,d*zoom,w*d/2,h*d/2)
    ctx.translate(-cx,-cy)
    ctx.drawImage(l2?inner:outer,-.5,-.5)
    if(!hidden){
     if(l2&&$('previewConfidence').checked)paintConfidence(ctx,preview)
     path(ctx,l2?f.poly:f.layers.L1.poly,true)
     ctx.lineWidth=1.7/zoom;ctx.strokeStyle=l2?'#71c7ff':'#45ecd5';ctx.stroke()
     if(l2&&patching){
      for(const p of options.patches)spot(ctx,[p.x,p.y],p.radius/f.s,'#e6f5ff15','#9acfff')
      if(hovering)spot(ctx,hovering,+radius.value/f.s,'#ffffff22','#fff')
     }
    }
   }
  }
  function fit(){
   const box=boundsOf(f.poly)
   cx=box.cx;cy=box.cy;zoom=.86*Math.min(right.clientWidth/box.w,right.clientHeight/box.h)
   render()
  }
  function updateInputs(){
   $('depthText').textContent=(+depth.value).toFixed(1)+' µm'
   $('widthText').textContent=(+width.value).toFixed(1)+' µm'
   $('radiusText').textContent=radius.value+' µm'
   $('deltaText').textContent=(+delta.value>0?'+':'')+(+delta.value).toFixed(1)+' µm'
   $('patchUndo').disabled=$('patchClear').disabled=!options.patches.length
   $('patchMode').setAttribute('aria-pressed',String(patching))
   $('patchMode').textContent=patching?'结束修正':'局部修正'
   $('patchHelp').textContent=(patching?'点击右图局部调整界面，拖动可平移。':'开启局部修正，点击右图调整界面。')+'当前 '+options.patches.length+' 处修正。'
   right.style.cursor=patching?'crosshair':'grab'
  }
  function describe(){
   const v=coverage(preview)
   status(summary(v))
   const mid=preview.info.medianDepth
   $('layerDepthNote').textContent='初始选区 L1 至 L2 界面中位距离 '+(mid==null?'未知':fmt(mid)+' µm')+' · 两层各沿自身法线投影'
   const range=fmt(options.depth-options.thickness/2)+'–'+fmt(options.depth+options.thickness/2)
   $('layerDetail').textContent='L2 向内 '+range+' µm。接近下层或堆栈边界时缩窄或留空。'+(editable?'仅采用后更新本期，L1 不变。':'只读对照，返回 L2 选区阶段可调节。')
  }
  async function process(){
   if(waiting||!queued||!dialog.open)return
   const {id,settings}=queued
   queued=null;waiting=true
   try{
    const value=await request('layerPreview',{i:f.i,poly:f.poly,settings})
    if(id!==serial||!dialog.open)return
    preview={...value,W:f.W,H:f.H,L:f.L,poly:f.poly}
    inner=raster(value.signal);describe();render()
    apply.disabled=!coverage(preview).coverage
   }catch(e){if(id===serial)status(e.message,true)}
   finally{
    waiting=false
    if(queued)process()
    else $('layerClose').disabled=false
   }
  }
  function change(){
   options={depth:+depth.value,thickness:+width.value,patches:options.patches}
   updateInputs()
   clearTimeout(timer);apply.disabled=true
   const id=++serial
   if(options.depth<options.thickness/2){
    queued=null
    status('投影带超出界面。请增加中心深度或减小厚度。',true)
    $('layerDetail').textContent='画面保留上一次有效预览。'
    return
   }
   status('正在按原始分辨率预览…')
   $('layerDetail').textContent='仅测量原图荧光，不补画细胞壁。'
   queued={id,settings:options}
   timer=setTimeout(process,70)
  }
  function patchList(patches){
   options={...options,patches};change()
  }
  depth.oninput=width.oninput=change
  radius.oninput=delta.oninput=()=>{updateInputs();render()}
  $('previewConfidence').onchange=render
  $('layerFit').onclick=fit
  $('patchMode').onclick=()=>{patching=!patching;updateInputs();render()}
  $('patchUndo').onclick=()=>patchList(options.patches.slice(0,-1))
  $('patchClear').onclick=()=>patchList([])
  $('resetBand').onclick=()=>{
   const defaults=freshSettings()
   depth.value=defaults.depth;width.value=defaults.thickness;change()
  }
  for(const canvas of [left,right]){
   const xy=e=>{const r=canvas.getBoundingClientRect();return [cx+(e.clientX-r.left-r.width/2)/zoom,cy+(e.clientY-r.top-r.height/2)/zoom]}
   canvas.onwheel=e=>{
    e.preventDefault()
    const [x,y]=xy(e),newZoom=clip(zoom*Math.exp(-.002*e.deltaY),.08,40)
    cx=x+(cx-x)*zoom/newZoom;cy=y+(cy-y)*zoom/newZoom;zoom=newZoom;render()
   }
   canvas.onpointerdown=e=>{
    if(e.button||drag)return
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,cx,cy};canvas.setPointerCapture(e.pointerId)
   }
   canvas.onpointermove=e=>{
    if(drag&&drag.id===e.pointerId){
     cx=drag.cx-(e.clientX-drag.x)/zoom;cy=drag.cy-(e.clientY-drag.y)/zoom
    }else if(patching&&canvas===right)hovering=xy(e)
    else return
    render()
   }
   canvas.onpointerleave=()=>{hovering=null;render()}
   canvas.onpointercancel=()=>{drag=null}
   canvas.onpointerup=e=>{
    const saved=drag;drag=null
    if(!saved||!patching||canvas!==right||!editable||Math.hypot(e.clientX-saved.x,e.clientY-saved.y)>4)return
    const [x,y]=xy(e)
    if(!hitCtx.isPointInPath(toPath(f.poly),x,y))return status('请在 L2 选区内点选。',true)
    if(!(preview.ht[Math.round(y)*f.W+Math.round(x)]<f.L-1))return status('此处没有可调整的 L2 投影。请先核查剖面或调整投影带。',true)
    if(+delta.value===0)return status('请设置非零 Z 位移。',true)
    if(options.patches.length>=120)return status('最多记录 120 处局部修正，请先撤回部分修正。',true)
    patchList([...options.patches,{x,y,radius:+radius.value,delta:+delta.value}])
   }
  }
  dialog.onkeydown=e=>{if(e.code==='KeyH'){hidden=true;render()}}
  window.addEventListener('keyup',e=>{if(hidden&&e.code==='KeyH'){hidden=false;render()}})
  window.addEventListener('resize',()=>{if(dialog.open)fit()})
  async function cancel(){
   if(applying)return
   serial++;queued=null;clearTimeout(timer)
   applying=true;dialog.inert=true
   try{
    while(waiting)await new Promise(r=>setTimeout(r,20))
    if(editable)await request('layerDiscard',{i:f.i})
    dialog.close()
   }catch(e){status(e.message,true);dialog.close()}
   finally{applying=false;dialog.inert=false}
  }
  $('layerClose').onclick=cancel
  dialog.oncancel=e=>{e.preventDefault();cancel()}
  dialog.onclose=()=>{if(!dialog.open){f=outer=inner=preview=options=drag=hovering=null;hidden=patching=false}}
  apply.onclick=async()=>{
   if(!editable||!preview.token||waiting||queued||applying)return
   applying=true;dialog.inert=true
   try{
    await request('layerApply',{i:f.i,token:preview.token})
    install(f,{ht:preview.ht,signal:preview.signal,confidence:preview.confidence,info:preview.info,l2Settings:preview.l2Settings})
    dialog.close()
    tell('已应用 '+tname(f.i)+' 的 L2 投影。确认选区后将使用此曲面分割。')
   }catch(e){status(e.message,true)}
   finally{applying=false;dialog.inert=false}
  }
  return ()=>{
   f=states.L2.frames[active];preview=f;options=f.l2Settings
   editable=isInner()&&phase==='sam'
   $('layerTitle').textContent=tname(active)+' · 双层对照'+(editable?'与 L2 投影':'')
   $('layerEdit').hidden=apply.hidden=!editable
   $('layerClose').textContent=editable?'取消':'关闭'
   apply.disabled=true;drag=hovering=null;patching=hidden=false
   depth.value=options.depth;width.value=options.thickness
   $('previewConfidence').checked=$('layerConfidence').checked
   outer=raster(f.layers.L1.signal);inner=f.img
   updateInputs();describe()
   dialog.showModal();fit()
  }
 })()

 function compare(){openLayerPreview()}
 return {clear,canLeave,detach,isInner,name,sync:syncPanel,checkCoverage,paintConfidence,section,correct,result}
})()
