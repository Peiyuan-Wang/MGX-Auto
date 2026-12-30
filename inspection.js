// Inspection overlays are in image coordinates, the same frame as the worker.
let showRaw=false,checkCursor={}
function hasAutoOutline(f){
 return !f.polyLocked&&(f.poly===f.proposal||JSON.stringify(f.poly)===JSON.stringify(f.proposal))
}
function inferredFlags(f,poly=f.poly){
 const gaps=f.domeInfo?.interpolated
 if(!gaps||poly.length!==f.proposal?.length)return []
 return gaps.map((gap,j)=>gap&&Math.hypot(poly[j][0]-f.proposal[j][0],poly[j][1]-f.proposal[j][1])<1e-4)
}
function profileSummary(f){
 const info=f.domeInfo
 if(!hasAutoOutline(f))return '保留已调整的边界。'+(inferredFlags(f).some(Boolean)?'橙点仍需核对。':'可用「查看侧面」核对沟谷。')
 if(info?.method==='manual-radius')return '采用手填半径，请沿剖面核对。'
 if(info?.method!=='valley')return '未找到足够的回升点，已用备用范围。请核对选区。'
 return '自动选区参考了 '+Math.round(info.coverage*100)+'% 方向的谷底。'+(info.interpolated?.some(Boolean)?'橙点为推算边界，建议用侧面核对。':'')
}
const beforeButton=$('compareRaw')
function compareInput(on){
 showRaw=on
 beforeButton.classList.toggle('on',on)
 beforeButton.textContent=on?'去噪前 · 松开返回':'按住看去噪前'
 redraw()
}
beforeButton.onpointerdown=e=>{beforeButton.setPointerCapture(e.pointerId);compareInput(true)}
beforeButton.onpointerup=beforeButton.onpointercancel=beforeButton.onlostpointercapture=beforeButton.onblur=()=>compareInput(false)
beforeButton.onkeydown=e=>{if(['Enter','Space'].includes(e.code)){e.stopPropagation();e.preventDefault();compareInput(true)}}
beforeButton.onkeyup=e=>{if(['Enter','Space'].includes(e.code))compareInput(false)}
window.addEventListener('blur',()=>{if(showRaw)compareInput(false)})
let profileDraft=null,profileOrigin=null,profileHandle=-1
function nextInferred(){
 const f=frames[active],flags=inferredFlags(f,profileDraft)
 for(let k=1;k<=flags.length;k++){
  const j=(profileHandle+k)%flags.length
  if(!flags[j])continue
  const [x,y]=profileDraft[j],[cx,cy]=profileOrigin
  profileHandle=j
  $('slopeAngle').value=(Math.round(Math.atan2(y-cy,x-cx)*180/Math.PI)+360)%180
  drawProfile();return
 }
 profileHandle=-1;drawProfile()
}
$('cycleInferred').onclick=nextInferred
$('profileBtn').onclick=()=>openProfile(false)
$('inspectInferred').onclick=()=>openProfile(true)
function openProfile(jump){return attempt(async()=>{
 const f=frames[active]
 if(phase==='sam'&&!f.layers?.L2)await applyNoise(f)
 profileDraft=f.poly
 dualSection.open(f,jump)
 const b=boundsOf(f.poly)
 profileOrigin=f.domeInfo?.method==='valley'?[f.domeInfo.peakX,f.domeInfo.peakY]:[b.cx,b.cy]
 $('profileTitle').textContent=tname(active)+'　表面侧视图'
 $('surfaceCheck').showModal()
 profileHandle=-1
 if(jump)nextInferred()
 else drawProfile()
})}
$('closeProfile').onclick=()=>$('surfaceCheck').close()
$('acceptProfile').onclick=()=>{
 const f=frames[active]
 if(profileDraft!==f.poly)recordSAM(f,{poly:profileDraft})
 $('surfaceCheck').close()
 tell('已采用侧面调整，可继续拖动白点或撤销。')
}
$('slopeAngle').oninput=()=>{profileHandle=-1;drawProfile()}
function drawProfile(){
 const f=frames[active],{W,H,s,dz,ht,L,domeInfo:info}=f,poly=profileDraft,b=boundsOf(poly)
 dualSection.reset()
 $('acceptProfile').hidden=f.poly===poly
 $('closeProfile').textContent=f.poly===poly?'返回':'放弃调整'
 const through=info?.method==='valley'
 const [cx,cy]=profileOrigin
 const angle=+$('slopeAngle').value*Math.PI/180,dx=Math.cos(angle),dy=Math.sin(angle)
 $('profileAngle').value=$('slopeAngle').value+'°'
 const flags=inferredFlags(f,poly)
 const target=flags[profileHandle]?poly[profileHandle]:null
 const side=target?((target[0]-cx)*dx+(target[1]-cy)*dy<0?-1:1):0
 $('cycleInferred').hidden=!flags.some(Boolean)||dualSection.visible()||phase!=='sam'
 $('cycleInferred').textContent=target?'下一个橙点':'定位橙点'
 $('profileTitle').textContent=tname(active)+(f.layers?.L2?'　'+(f.layer||'L1'):'')+'　表面侧视图'+(target?'　推算点 '+(profileHandle+1)+' · '+(side<0?'A':'B')+' 侧':'')
 const span=Math.max(b.x1-cx,cx-b.x0,b.y1-cy,cy-b.y0)*1.27
 const intersections=[]
 for(let j=0;j<poly.length;j++){
  const [ax,ay]=poly[j],[bx,by]=poly[(j+1)%poly.length]
  const a=(ay-cy)*dx-(ax-cx)*dy,h=(by-cy)*dx-(bx-cx)*dy
  if((a>0)===(h>0))continue
  const u=a/(a-h)
  intersections.push((ax+u*(bx-ax)-cx)*dx+(ay+u*(by-ay)-cy)*dy)
 }
 const map=$('sectionMap'),a=map.getContext('2d'),k=map.width/(span*2)
 a.fillStyle='#0b2328';a.fillRect(0,0,map.width,map.height)
 a.save();a.translate(map.width/2,map.height/2);a.scale(k,k);a.translate(-cx,-cy)
 a.drawImage(f.img,-.5,-.5);path(a,poly,true)
 if(dualSection.visible()){a.strokeStyle='#082639';a.lineWidth=4.5/k;a.stroke()}
 a.strokeStyle=f.layer==='L2'?'#76b9ff':'#20f5db';a.lineWidth=2.3/k;a.stroke()
 path(a,[-span,span].map(t=>[cx+dx*t,cy+dy*t]));a.strokeStyle='white';a.lineWidth=2/k;a.stroke()
 spot(a,[cx,cy],5.5/k,'#ffc451','#2f2014')
 for(const t of intersections)spot(a,[cx+dx*t,cy+dy*t],6/k,'#1effd7','#053c38')
 for(let i=0;i<flags.length;i++)if(flags[i])spot(a,poly[i],(i===profileHandle?9:4)/k,'#ffae36',i===profileHandle?'#fff':'#803818')
 a.restore()
 a.font='bold 22px sans-serif';a.textAlign='center'
 for(const dir of [-1,1]){
  const t=dir*span*.91,x=map.width/2+t*dx*k,y=map.height/2+t*dy*k
  spot(a,[x,y],16,'#112c34');a.fillStyle='white';a.fillText(dir<0?'A':'B',x,y+7)
 }
 const px=t=>[cx+t*dx,cy+t*dy]
 if(dualSection.visible()){
  dualSection.draw(f,span,px,intersections)
  return
 }
 const data=[]
 for(let i=-400;i<=400;i++){
  const t=i*span/400,[x,y]=px(t)
  if(x<0||y<0||x>=W-1||y>=H-1){data.push(null);continue}
  const j=Math.floor(y)*W+Math.floor(x),u=x%1,v=y%1
  if([j,j+1,j+W,j+W+1].some(p=>ht[p]>=L-1)){data.push(null);continue}
  const z=(1-v)*((1-u)*ht[j]+u*ht[j+1])+v*((1-u)*ht[j+W]+u*ht[j+W+1])
  data.push(z<L-1?[t,z*dz]:null)
 }
 const plot=$('heightProfile'),g=plot.getContext('2d')
 g.fillStyle='#f0f6f5';g.fillRect(0,0,plot.width,plot.height)
 plot.onclick=null
 const depth=data.filter(Boolean).map(v=>v[1])
 if(!depth.length){$('profileNote').textContent='当前剖面没有可用的表面数据。请调整角度。';return}
 const top=Math.min(...depth),range=Math.max(4,Math.ceil(Math.max(...depth)-top)+1)
 const X=t=>525+425*t/span,Y=z=>80+320*(z-top)/range
 g.textAlign='left';g.font='22px sans-serif';g.fillStyle='#345957';g.fillText('相对高度 (µm)',32,43);g.fillText('A',98,68);g.fillText('B',937,68)
 g.textAlign='right'
 for(let j=0;j<=4;j++){
  const y=80+80*j
  g.fillText((range*(4-j)/4).toFixed(1),83,y+7)
  path(g,[[100,y],[950,y]]);g.strokeStyle='#c8dcd7';g.lineWidth=1.5;g.stroke()
 }
 g.textAlign='center'
 for(let j=-2;j<=2;j++)g.fillText((j*span*s/2).toFixed(1),X(j*span/2),439)
 g.fillText('沿剖面的距离 (µm)',525,483)
 g.setLineDash([9,6]);g.lineWidth=3
 for(const t of [0,...intersections]){
  path(g,[[X(t),69],[X(t),400]]);g.strokeStyle=t===0?'#d48b08':side*t>0?'#e06f1b':'#07b79f';g.stroke()
 }
 g.setLineDash([]);g.strokeStyle='#153d4b';g.lineWidth=4;g.lineJoin='round'
 let start=true;g.beginPath()
 for(const p of data){
  if(!p){start=true;continue}
  if(start)g.moveTo(X(p[0]),Y(p[1]))
  else g.lineTo(X(p[0]),Y(p[1]))
  start=false
 }
 g.stroke()
 // Preview a smooth displacement of just this arc. Apply to the main
 // editor only on acceptance, never just on viewing or rotating the slice.
 if(phase==='sam')plot.onclick=e=>{
  const rect=plot.getBoundingClientRect()
  const x=(e.clientX-rect.left)*plot.width/rect.width,y=(e.clientY-rect.top)*plot.height/rect.height
  const at=data[Math.round((x-525)*400/425)+400]
  const note=t=>{$('profileNote').textContent=t}
  if(intersections.length!==2||intersections[0]*intersections[1]>=0)
   return note('当前剖面没有在中心两侧各穿过一次选区。请返回主图调整。')
  if(!at||Math.abs(y-Y(at[1]))>40)return note('请点击深色高度曲线上的位置。')
  const t=at[0],old=intersections.find(q=>q*t>0)
  if(!old||Math.abs(old-t)>.38*Math.abs(old))return note('调整幅度较大，建议返回主图重新圈选。')
  const [ax,ay]=px(old),width=Math.max(5/s,.22*Math.abs(old))
  const offsets=poly.map(([u,v])=>Math.exp(-((u-ax)**2+(v-ay)**2)/(2*width*width)))
  const max=Math.max(...offsets)
  if(max<.05)return note('附近控制点不足，请返回主图调整。')
  const next=poly.map(([u,v],j)=>{
   const shift=(t-old)*Math.max(0,offsets[j]/max-.01)/.99
   return limitPoint(f,[u+shift*dx,v+shift*dy])
  })
  if(!validPoly(next)||!simpleOutline(next)||polyArea(next)*s*s<120)return note('这样会引起边界交叉或过小，请选更近的位置。')
  profileDraft=next;drawProfile()
 }
 $('profileNote').textContent=(target?'橙色虚线是当前待查位置。请核对附近是否有明确的沟谷。':'')+'黄点为'+(through?'自动估计的顶部':'当前选区外框中心')+'。曲线来自当前投影的表面高度估计，缺少有效信号处留空。'+(intersections.length===2?'':'这条剖面与选区有 '+intersections.length+' 个交点，请检查范围。')
}
// The original stack and both surfaces are sampled on precisely the white line
// shown in the overview. The display is always oriented from outside to inside.
const dualSection=(()=>{
 const dialog=$('surfaceCheck'),plot=$('heightProfile'),g=plot.getContext('2d')
 const guide=dialog.querySelector('p'),defaultHelp=guide.textContent
 guide.insertAdjacentHTML('beforebegin',`
  <div id="sectionSwitch" hidden>
   <label id="sectionModeWrap">视图<select id="sectionMode"><option value="raw">原始荧光与双层位置</option><option value="boundary">编辑当前选区边界</option></select></label>
   <label id="sectionLinesWrap"><input id="sectionLines" type="checkbox" checked>显示曲面线</label>
   <div id="sectionLegend"><span>L1 外表面</span><span>L2 界面</span><span>低置信</span></div>
  </div>`)
 $('profileNote').insertAdjacentHTML('beforebegin',`
  <div id="sectionEdit" hidden>
   <label>半径 <input type="range" id="sectionRadius" min="2" max="20" step="0.5" value="6"><output id="sectionRadiusValue">6 µm</output></label>
   <output id="sectionShift"></output>
   <button id="sectionClear" disabled>清除选点</button>
   <button id="sectionApply" disabled>应用局部修正</button>
  </div>`)
 const group=$('sectionSwitch'),mode=$('sectionMode'),lines=$('sectionLines'),radius=$('sectionRadius'),note=$('profileNote')
 const canCorrect=f=>phase==='sam'&&f?.layer==='L2'&&!!f.layers?.L2
 const visible=()=>!group.hidden&&mode.value==='raw'
 let token=0,loading=false,pending=null,timer,working=false,point=null,paint=null,feedback=''
 function controls(){
  $('sectionRadiusValue').value=radius.value+' µm'
  $('sectionApply').disabled=$('sectionClear').disabled=working||!point
  $('sectionShift').value=point?'Z '+(point.delta>0?'+':'')+point.delta.toFixed(2)+' µm':'尚未选点'
  for(const id of ['closeProfile','sectionMode','slopeAngle','sectionRadius','sectionLines'])$(id).disabled=working
 }
 function reset(){
  clearTimeout(timer);token++;pending=point=paint=null
  plot.onclick=$('sectionMap').onclick=null;plot.dataset.ready='false'
  const raw=visible()
  const f=frames[active]
  const edit=raw&&canCorrect(f)
  $('sectionEdit').hidden=!edit
  $('sectionLinesWrap').hidden=$('sectionLegend').hidden=!raw
  if(!group.hidden)guide.textContent=raw?
    '点击投影图选择白线方向，剖面纵轴从组织外侧向内。'+(edit?'点击剖面中的真实层间壁，核对位移后应用。':'请在 L2 选区阶段校正界面。'):
    defaultHelp
  controls()
  mode.disabled=working||!!f&&profileDraft!==f.poly
 }
 function open(f,jump){
  feedback=''
  group.hidden=!f.layers?.L1||!f.layers?.L2
  $('sectionModeWrap').hidden=phase!=='sam'
  mode.value=jump&&phase==='sam'?'boundary':'raw'
  lines.checked=true
  guide.textContent=defaultHelp
 }
 dialog.addEventListener('close',()=>{if(!dialog.open)reset()})
 dialog.addEventListener('cancel',e=>{if(working)e.preventDefault()})
 mode.onchange=()=>{profileHandle=-1;drawProfile()}
 lines.onchange=()=>paint?.()
 radius.oninput=()=>{controls();paint?.()}
 $('sectionClear').onclick=()=>{point=null;controls();paint?.()}
 $('sectionApply').onclick=async()=>{
  const f=frames[active]
  if(!point||working||!canCorrect(f))return
  const patch={...point,radius:+radius.value}
  const j=Math.round(point.y)*f.W+Math.round(point.x),before=f.ht[j]
  working=true;controls();note.textContent='正在重投影 L2…'
  try{
   const result=await layerUI.correct(f.i,patch)
   if(result===false){note.textContent='未应用修正，原曲面已保留。';return}
   const frame=frames[active],after=frame.ht[j]
   feedback=after>=frame.L-1?'修正后此处无有效投影。请撤回或缩小修正量。':
    '已更新 L2，最近像素的实际 Z 位移为 '+((after-before)*frame.dz).toFixed(2)+' µm。'
   profileDraft=frame.poly
   drawProfile()
  }catch(e){note.textContent=e.message||'L2 局部修正失败。'}
  finally{working=false;controls()}
 }
 // Keep the worker queue bounded to one request and the latest desired angle.
 async function read(){
  if(loading||!pending)return
  const {key,f,points,draw}=pending
  pending=null;loading=true
  try{
   const result=await layerUI.section(f.i,points)
   if(key!==token||!dialog.open||f!==frames[active])return
   if(result.width!==points.length||result.height!==f.L||result.gray.length!==points.length*f.L)throw Error('切面尺寸与原图不一致。')
   draw(result)
  }catch(e){
   if(key===token&&dialog.open)note.textContent=e.message||'剖面读取失败。请更换角度或重新打开。'
  }finally{loading=false;if(pending)read()}
 }
 function draw(f,span,px,intersections){
  const {W,H,L,s,dz,layers}=f,edit=canCorrect(f),left=91,top=66,w=852,h=339
  const X=t=>left+w/2+w*t/(2*span),Y=z=>top+(.5+z/dz)*h/L
  const points=Array.from({length:w},(_,j)=>px(((j+.5)/w*2-1)*span))
  const layerAt=(field,[x,y],offset)=>{
   if(x<0||y<0||x>=W-1||y>=H-1)return null
   const i=Math.floor(x)+Math.floor(y)*W,u=x%1,v=y%1,ht=field.ht
   if([i,i+1,i+W,i+W+1].some(k=>!(ht[k]>=0&&ht[k]<L-1)))return null
   const z=dz*((1-v)*((1-u)*ht[i]+u*ht[i+1])+v*((1-u)*ht[i+W]+u*ht[i+W+1]))-offset
   const low=field.confidence?.[Math.round(y)*W+Math.round(x)]<128
   return {z,low}
  }
  const outer=points.map(p=>layerAt(layers.L1,p,.9)),inner=points.map(p=>layerAt(layers.L2,p,0))
  const map=$('sectionMap'),ctx=map.getContext('2d'),baseMap=ctx.getImageData(0,0,map.width,map.height)
  const k=map.width/(2*span),[cx,cy]=px(0)
  map.onclick=e=>{
   if(working)return
   const b=map.getBoundingClientRect(),u=(e.clientX-b.left)/b.width-.5,v=(e.clientY-b.top)/b.height-.5
   if(Math.hypot(u,v)<.01)return
   $('slopeAngle').value=(Math.round(Math.atan2(v,u)*180/Math.PI)+360)%180
   profileHandle=-1;drawProfile()
  }
  const background=()=>{
   g.fillStyle='#071b22';g.fillRect(0,0,plot.width,plot.height)
   g.textAlign='left';g.font='21px system-ui';g.fillStyle='#d9eee9'
   g.fillText('向内深度 (µm)',21,38);g.fillText('A',left,60);g.fillText('B',left+w-16,60)
   g.textAlign='right'
   for(let j=0;j<=4;j++){
    const z=(L-1)*dz*j/4
    g.fillText(z.toFixed(1),left-12,Y(z)+7)
   }
   g.textAlign='center'
   for(let j=-2;j<=2;j++)g.fillText((j*span*s/2).toFixed(1),X(j*span/2),441)
   g.fillText('沿剖面的距离 (µm)',left+w/2,483)
  }
  background();note.textContent='正在读取原始荧光剖面…'
  plot.dataset.ready='false'
  pending={key:token,f,points,draw:({gray})=>{
   const image=document.createElement('canvas')
   image.width=w;image.height=L
   const pixels=image.getContext('2d'),data=pixels.createImageData(w,L),buf=data.data
   for(let i=0;i<gray.length;i++){
    buf[i*4]=buf[i*4+1]=buf[i*4+2]=gray[i];buf[i*4+3]=255
   }
   pixels.putImageData(data,0,0)
   const info=feedback+'从原图'+(f.reverse?'末层':'首层')+'向内，超出堆栈或缺少高度处断开。'+(edit?'单次 Z 调整最多 4 µm。':'')
   feedback=''
   const line=(rows,color,low)=>{
    g.beginPath();let start=true
    for(let j=0;j<w;j++){
     const row=rows[j]
     if(!row||row.low!==low){start=true;continue}
     const x=left+j+.5,y=Y(row.z)
     if(start)g.moveTo(x,y)
     g.lineTo(x+.5,y);start=false
    }
    g.lineWidth=4.4;g.strokeStyle='#081725a8';g.stroke()
    g.lineWidth=2.6;g.strokeStyle=color;g.stroke()
   }
   paint=()=>{
    background()
    ctx.putImageData(baseMap,0,0)
    g.save()
    g.beginPath();g.rect(left,top,w,h);g.clip()
    g.imageSmoothingEnabled=false;g.drawImage(image,left,top,w,h)
    if(lines.checked){
     g.lineWidth=1.8;g.strokeStyle='#ffffff9e';g.setLineDash([6,6])
     for(const t of intersections){path(g,[[X(t),top],[X(t),top+h]]);g.stroke()}
     g.setLineDash([])
     line(outer,'#31ffde',false);line(inner,'#76b9ff',false);line(inner,'#ffab3d',true)
    }
    if(point){
     const x=map.width/2+k*(point.x-cx),y=map.height/2+k*(point.y-cy)
     ctx.save();ctx.strokeStyle='white';ctx.lineWidth=2
     ctx.beginPath();ctx.arc(x,y,k*Number(radius.value)/s,0,Math.PI*2);ctx.stroke()
     spot(ctx,[x,y],4,'#ffcf64','#1c3443');ctx.restore()
     const t=(point.x-cx)*Math.cos(+$('slopeAngle').value*Math.PI/180)+(point.y-cy)*Math.sin(+$('slopeAngle').value*Math.PI/180)
     const z=inner[Math.floor(X(t)-left)].z,x0=X(t),y0=Y(z+point.delta)
     path(g,[[x0,Y(z)],[x0,y0]]);g.strokeStyle='#ffcc60';g.lineWidth=2;g.stroke()
     spot(g,[x0,y0],6,'#ffcc60','#161e24')
    }
    g.restore()
    note.textContent=point?'投影图白圈标记修正范围，剖面黄点为目标位置。实际位移受相邻层间距限制。':info
   }
   plot.dataset.ready='true'
   paint()
   if(edit)plot.onclick=e=>{
    if(working)return
    const rect=plot.getBoundingClientRect(),x=(e.clientX-rect.left)*plot.width/rect.width,y=(e.clientY-rect.top)*plot.height/rect.height
    const j=Math.floor(x-left),a=outer[j],b=inner[j],target=((y-top)*L/h-.5)*dz
    const reject=text=>{point=null;paint();controls();note.textContent=text}
    if(!a||!b||target<0||target>(L-1)*dz)return reject('此处没有可调整的 L2 界面，请改选有效高度附近的位置。')
    if(target<=a.z)return reject('L2 界面应位于 L1 表面下方。')
    const delta=target-b.z
    if(Math.abs(delta)>4)return reject('单次调整不能超过 4 µm，请核对层间壁的位置。')
    const [u,v]=points[j]
    point={x:u,y:v,delta}
    controls();paint()
   }
  }}
  timer=setTimeout(read,65)
 }
 return {open,visible,draw,reset}
})()

function carryChecks(prev,next,i,mapping){
 next.segStats=prev.segStats
 next.dropped=prev.dropped.filter(p=>{
  const f=frames[i]
  return f&&!next.labels[2*Math.round(p.ys/2)*f.W+2*Math.round(p.xs/2)]
 })
 for(const old of prev.cells){
  const id=mapping?mapping[old.id]:old.id
  if(id&&next.cells[id-1]){
   const row=next.cells[id-1]
   row.flags=[...new Set([...old.flags.filter(t=>!t.startsWith('两格对应一格')),...row.flags])]
  }
 }
}
const gapCache=new WeakMap(),hitCtx=document.createElement('canvas').getContext('2d')
function gapList(g){
 if(gapCache.has(g))return gapCache.get(g)
 // Combine closed internal gaps with uncertain edge candidates. A filled
 // candidate or a candidate inside a closed gap must not appear twice.
 const list=[...g.pockets]
 const ctx=hitCtx
 const rings=list.map(p=>toPath(p.xy))
 for(const v of g.dropped){
  if(!rings.some(p=>ctx.isPointInPath(p,v.xs,v.ys)))list.push({...v,point:[v.xs,v.ys]})
 }
 gapCache.set(g,list)
 return list
}
function auditCells(g){
 return {segStats:g.segStats,pockets:gapList(g).map(({xs,ys,area,reason})=>({xs,ys,area,reason})),
  alerts:g.cells.filter(r=>r.flags?.length).map(({id,flags})=>({id,flags}))}
}
function syncChecks(g){
 const n=gapList(g).length,flags=g.cells.filter(r=>r.flags?.length).length
 $('nextGap').disabled=!n;$('nextGap').textContent='定位空白 '+n
 $('nextFlag').hidden=!flags;$('nextFlag').textContent='逐个核查 '+flags+' 格'
 $('qualityInfo').textContent=tname(active)+' · '+(g.segStats?.excluded||0)+' 格越界已排除。'+(g.segStats?.missingLayer?g.segStats.missingLayer+' 格因缺少 L2 高度已排除。':'')+(n?'粉色斜纹处未计入，请核查。':'仅保留完整圈内细胞。')
}
$('nextGap').onclick=()=>{
 const f=frames[active],g=scene.cells[active],list=gapList(g)
 if(!list.length)return
 const key='g'+active,k=checkCursor[key]||0,p=list[k%list.length]
 checkCursor[key]=k+1;chosen={};pending=null
 f.cx=p.point[0];f.cy=p.point[1];f.z=Math.min(f.canvas.clientWidth,f.canvas.clientHeight)*f.s/25
 $('gapLayer').checked=true;mode('insert')
 tell(tname(active)+'　'+p.reason+'，约 '+p.area.toFixed(1)+' µm²。核对亮壁后点击补回，或沿一格空白画一圈。')
}
$('nextFlag').onclick=()=>{
 const list=scene.cells[active].cells.filter(r=>r.flags?.length)
 if(!list.length)return
 const key='a'+active,k=checkCursor[key]||0
 checkCursor[key]=k+1
 $('lines').checked=$('uncertain').checked=true;mode('inspect');selectCell(active,list[k%list.length].id,true)
}
function drawChecks(a,f,z){
 a.save()
 if($('gapLayer').checked)for(const p of gapList(scene.cells[f.i])){
  a.save();path(a,p.xy,true);a.strokeStyle='#ff87b6';a.lineWidth=1.6/z;a.stroke();a.clip()
  const {x0,x1,y0,y1,h}=boundsOf(p.xy)
  a.beginPath();a.lineWidth=1/z
  for(let x=x0-h;x<x1;x+=6/z){a.moveTo(x,y1);a.lineTo(x+h,y0)}
  a.stroke();a.restore()
 }
 if($('samOutline').checked){
  path(a,f.poly,true);a.setLineDash([7/z,5/z]);a.strokeStyle='#071d2bd9';a.lineWidth=4/z;a.stroke()
  a.strokeStyle='#fff';a.lineWidth=2/z;a.stroke()
 }
 a.restore()
}
function visibleCell(f,pt){
 const cells=scene.cells[f.i].cells,idx=hit(f,pt)
 const ctx=hitCtx
 const inside=c=>ctx.isPointInPath(toPath(c.xy),...pt)
 if(idx&&inside(cells[idx-1]))return idx
 return cells.find(inside)?.id||0
}
function nearestLabel(f,[x,y],id){
 let best=Infinity,result
 for(let v=2*Math.round(y/2)-4;v<=y+5;v+=2)for(let u=2*Math.round(x/2)-4;u<=x+5;u+=2){
  const d=(x-u)**2+(y-v)**2
  if(d<best&&hit(f,[u,v])===id){result=[u,v];best=d}
 }
 return result
}

function orientationWarnings(views=frames){
 const notes=[]
 for(const f of views){
  const msg=[f.orientation?.warning,f.surfaceInfo?.warning,hasAutoOutline(f)&&f.domeInfo?.warning].filter(Boolean).join(' ')
  if(msg)notes.push(tname(f.i)+' '+msg)
 }
 if(views.length===2){
  const r=views.map(f=>Math.sqrt(polyArea(f.poly)/Math.PI)*f.s)
  if(Math.min(...r)<Math.max(...r)*.6)notes.push('两期选区半径相差较大，请检查方向与标定。')
  if(views[0].reverse!==views[1].reverse)notes.push('两图使用不同层序，请核对两侧是否都能看到清晰的表层细胞壁。')
 }
 return notes
}
function syncOrientation(f){
 $('orderTitle').textContent=tname(f.i)+' 表面方向'
 $('frameOrder').value=f.order
 const direction=f.reverse?'末层':'首层'
 $('orientationInfo').textContent='从'+direction+'看 · '+f.L+' 层 · 层距 '+Number(f.dz.toFixed(4))+' µm'
 const notes=orientationWarnings()
 $('orientationWarn').hidden=!notes.length
 $('orientationWarn').textContent=notes.join(' ')
}
$('frameOrder').onchange=()=>attempt(async()=>{
 const f=frames[active],order=$('frameOrder').value,before=samState(f)
 if(order===f.order)return
 if((f.paint.length||f.localNoise)&&!confirm('切换方向会重新定位表面并清除本图已有的涂抹与局部修复，可撤销。继续吗？')){sync();return}
 const keep=!hasAutoOutline(f)
 Object.assign(f,{order,paint:[],localNoise:null})
 try{await applyNoise(f)}
 catch(e){Object.assign(f,before);sync();throw e}
 const change=keep?{order}:{order,poly:f.proposal}
 recordSAM(f,change,before)
 fitView(f,false);redraw()
 tell(tname(f.i)+' 表面已更新。'+(keep?'保留了已调整的选区。可点击「恢复自动选区」采用新建议。':'请核对亮壁和 SAM 边界。'))
})
function syncPairReview(){
 const list=scene.conflicts||[],p=chosen.conflict
 $('pairReview').hidden=!list.length||scene.dirty
 if(!list.length||scene.dirty)return
 $('conflictCount').textContent=list.length+' 组'
 $('mergeConflict').disabled=!p
 $('nextConflict').textContent=p?'下一处':'定位对照'
 $('conflictInfo').textContent=p?'0 h #'+p.a+'、#'+p.b+' → 24 h #'+p.late+'。'+p.reason+'。':'优先核对 0 h 是否把杂信号误作细胞壁。'
}
$('nextConflict').onclick=()=>{
 const list=scene.conflicts
 if(!list?.length||scene.dirty)return
 const k=(list.indexOf(chosen.conflict)+1)%list.length,p=list[k]
 setFocus(-1);mode('inspect');active=0;pending=null;chosen={conflict:p}
 $('lines').checked=true
 for(const f of frames){
  const layer=scene.cells[f.i].cells
  const xy=(f.i?[p.late]:[p.a,p.b]).flatMap(id=>layer[id-1].xy)
  const {cx,cy,w,h}=boundsOf(xy);f.cx=cx;f.cy=cy
  f.z=Math.min(f.canvas.clientWidth,f.canvas.clientHeight)/Math.max(24/f.s,w*1.5,h*1.5)
 }
 sync();redraw()
 tell('第 '+(k+1)+' / '+list.length+' 组，配准后两格覆盖晚期格 '+Math.round(p.share*100)+'%。按住 H 核对原图，必要时合并 0 h 或切开 24 h。')
}
$('mergeConflict').onclick=()=>attempt(async()=>{
 const p=chosen.conflict
 if(!p||scene.dirty||!scene.conflicts.includes(p))return
 const f=frames[0],layer=scene.cells[0]
 const points=[p.a,p.b].map(id=>{
  const r=layer.cells[id-1]
  const xy=[(f.W-1)/2+r.center[0]/f.s,(f.H-1)/2-r.center[1]/f.s]
  if(hit(f,xy)===id)return xy
  const j=layer.labels.indexOf(id)
  return [j%f.W,j/f.W|0]
 })
 if(!confirm('确认 0 h #'+p.a+' 和 #'+p.b+' 之间没有真实细胞壁，并合并这两格吗？相关关联将重新计算。'))return
 await edit(f,'merge',points)
})
