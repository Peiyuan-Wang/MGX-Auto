// Slider comparisons run in the existing local worker. Only the confirmed,
// full-size surface becomes visible to segmentation or Agent evidence.
function thresholdSummary(info){
 if(!info)return ''
 const gray=x=>Number.isFinite(x)?Number(x.toFixed(1)):'—'
 return '阈值中位数 '+gray(info.p50)+' · 中央表面覆盖 '+(info.coverage*100).toFixed(1)+'%'
}
function syncThreshold(f){
 const v=f.thresholdScale??1
 $('surfaceThreshold').textContent='表面阈值与预览　'+v.toFixed(2)+'×'
 $('thresholdInfo').textContent=thresholdSummary(f.surfaceInfo)
}
;(()=>{
 const modal=$('thresholdDialog'),slider=$('thresholdSlider'),full=$('fullThreshold')
 const accept=$('acceptThreshold'),cancel=$('thresholdClose'),reset=$('thresholdReset')
 const left=$('thresholdBefore'),right=$('thresholdAfter')
 let f,view,preview,keep,erase,drag,busy=false,pending=null,serial=0,closing=false
 const fmt=v=>Number(v).toFixed(2)+'×'
 function status(message,error=false){
  $('thresholdStatus').textContent=message
  $('thresholdStatus').classList.toggle('error',error)
 }
 function controls(){
  const v=+slider.value,exact=preview?.full&&preview.thresholdScale===v
  const locked=closing||busy==='exact'||busy==='commit'||pending?.exact===true
  slider.disabled=locked;reset.disabled=locked||v===1
  cancel.disabled=closing||busy==='commit'
  full.disabled=locked||exact
  accept.disabled=locked||v===f.thresholdScale
  accept.textContent=exact?'采用此阈值':'采用并重算'
  $('thresholdValue').value=fmt(v)
 }
 function raster(im){
  const c=document.createElement('canvas')
  c.width=im.W;c.height=im.H
  const a=c.getContext('2d'),pixels=a.createImageData(im.W,im.H),data=pixels.data
  for(let j=0;j<im.signal.length;j++){
   data[j*4]=data[j*4+1]=data[j*4+2]=im.signal[j];data[j*4+3]=255
  }
  a.putImageData(pixels,0,0)
  return c
 }
 function fit(all){
  const b=all?{cx:(f.W-1)/2,cy:(f.H-1)/2,w:f.W,h:f.H}:boundsOf(f.poly)
  view={x:b.cx,y:b.cy,z:Math.min(left.clientWidth/b.w,left.clientHeight/b.h)*(all?.98:.75)}
  paintPair()
 }
 function paintPair(){
  if(!modal.open||!view)return
  for(const c of [left,right]){
   const q=c===right?preview:f
   if(!q)continue
   const {x,y,z}=view,d=Math.min(devicePixelRatio,2)
   c.width=Math.round(c.clientWidth*d);c.height=Math.round(c.clientHeight*d)
   const a=c.getContext('2d')
   a.setTransform(z*d,0,0,z*d,c.width/2-x*z*d,c.height/2-y*z*d)
   a.filter='contrast('+$('contrast').value+'%)'
   a.drawImage(q.img,-.5,-.5,f.W,f.H)
   a.filter='none'
   if($('thresholdOutline').checked){
    const poly=keep||q===f?f.poly:q.poly.map(([u,v])=>[(u+.5)*f.W/q.W-.5,(v+.5)*f.H/q.H-.5])
    path(a,poly,true);a.lineWidth=3/z;a.strokeStyle='#06272da6';a.stroke()
    a.lineWidth=1.65/z;a.strokeStyle=c===left?'#ffffff':'#20ffcf';a.stroke()
   }
  }
 }
 for(const c of [left,right]){
  c.onwheel=e=>{
   e.preventDefault()
   const {width,height}=c.getBoundingClientRect(),k=view.z
   view.z=clip(k*Math.exp(-e.deltaY*.002),Math.min(width/f.W,height/f.H)*.65,36)
   view.x+=(e.offsetX-width/2)*(1/k-1/view.z)
   view.y+=(e.offsetY-height/2)*(1/k-1/view.z)
   paintPair()
  }
  c.onpointerdown=e=>{c.setPointerCapture(e.pointerId);drag={x:e.clientX,y:e.clientY}}
  c.onpointermove=e=>{
   if(!drag||!c.hasPointerCapture(e.pointerId))return
   view.x=clip(view.x-(e.clientX-drag.x)/view.z,0,f.W-1)
   view.y=clip(view.y-(e.clientY-drag.y)/view.z,0,f.H-1)
   drag={x:e.clientX,y:e.clientY};paintPair()
  }
  c.onlostpointercapture=()=>{drag=null}
 }
 $('thresholdFit').onclick=()=>fit(true)
 $('thresholdFocus').onclick=()=>fit(false)
 $('thresholdOutline').onchange=paintPair
 new ResizeObserver(paintPair).observe(left.parentElement)
 function show(q){
  preview=q
  if(q!==f&&!q.img)q.img=raster(q)
  const type=q===f?'当前':q.full?'原分辨率':'快速预览'
  $('thresholdAfterLabel').textContent=type+'　'+fmt(q.thresholdScale)
  const info=q.surfaceInfo,warnings=[info?.warning,q.domeInfo?.warning].filter(Boolean)
  const radius=Math.sqrt(polyArea(q.poly)/Math.PI)*q.s
  status([type,thresholdSummary(info),keep?'保留当前选区':'选区等效半径 '+radius.toFixed(1)+' µm',...warnings].filter(Boolean).join('　'),!!warnings.length)
  paintPair()
 }
 async function close(){
  closing=true;pending=null;serial++;controls()
  if(busy){status('正在取消，已应用的结果不会改变。');return}
  try{await request('thresholdDiscard')}finally{modal.close()}
 }
 async function process(){
  if(busy||!pending||closing)return
  const {exact,save,id,scale}=pending
  pending=null;busy=exact?'exact':'quick';controls()
  try{
   if(scale===f.thresholdScale){show(f);return}
   let result=preview
   if(!(result?.full&&result.thresholdScale===scale)){
    status(exact?'正在从原始堆栈重算表面与投影…':'计算快速预览中…')
    result=await request('thresholdPreview',{i:f.i,scale,full:exact,poly:f.poly,erase})
   }
   // Draw successive completed previews while dragging. The label always
   // names the rendered scale. Only the last request can be committed.
   if(id!==serial||closing){
    preview=null
    if(!closing&&!result.full&&pending&&!pending.exact)show(result)
    return
   }
   show(result)
   if(!save)return
   if(!result.full||result.thresholdScale!==scale)throw Error('须用原分辨率重算后采用。')
   busy='commit';controls()
   const before=samState(f)
   await request('thresholdCommit',{i:f.i,scale})
   f.localNoise=null
   installProjection(f,result)
   const change={thresholdScale:scale,localNoise:null}
   if(!keep)change.poly=f.proposal
   recordSAM(f,change,before)
   modal.close();fitView(f,false);redraw()
   tell(tname(f.i)+' 已采用 '+fmt(scale)+' 局部阈值，'+(keep?'保留原选区。':'已按新表面重新寻找谷底。')+'可撤销。')
  }catch(e){
   preview=null;status((e.message||'预览失败')+' 当前结果未改动。',true)
  }finally{
   busy=false;controls()
   if(closing)close()
   else if(pending)process()
  }
 }
 function update(exact=false,save=false){
  if(closing||busy==='exact'||busy==='commit')return
  pending={id:++serial,scale:+slider.value,exact,save}
  controls()
  if(busy)status('计算预览中，当前显示的倍数见图中标签。')
  else process()
 }
 slider.oninput=()=>update()
 reset.onclick=()=>{slider.value=1;update()}
 full.onclick=()=>update(true)
 accept.onclick=()=>update(true,true)
 cancel.onclick=()=>close()
 modal.oncancel=e=>{e.preventDefault();if(!cancel.disabled)close()}
 modal.onclose=()=>{f=null;erase=null;preview=null;view=null;drag=null}
 $('surfaceThreshold').onclick=()=>attempt(async()=>{
  f=frames[active]
  await applyNoise(f)
  closing=false;busy=false;pending=null;keep=!hasAutoOutline(f)
  erase=f.paint.length?noiseMask(f):null
  $('thresholdTitle').textContent=tname(f.i)+'　表面阈值'
  $('thresholdBeforeLabel').textContent='已应用　'+fmt(f.thresholdScale)
  $('thresholdKeep').textContent=(keep?'保留手调轮廓，选「恢复自动选区」可换用新建议。':'采用后将根据新表面更新自动选区。')+
   (f.localNoise?' 将清除原阈值下的单点去噪例外。':'')+(erase?' 保留手动涂抹。':'')
  slider.value=f.thresholdScale;modal.showModal()
  show(f);fit(false);controls();slider.focus()
 })
})()
