// Both measured surfaces share the original calibrated coordinate system.
// An orthographic software rasterizer keeps this available offline without WebGL.
const openSurface3D=(()=>{
 const modal=document.createElement('dialog')
 modal.id='surface3D'
 modal.setAttribute('aria-labelledby','title3D')
 modal.innerHTML=`
  <div class="s3-header">
   <div><h2 id="title3D">SAM 三维表面</h2><small id="meta3D"></small></div>
   <button id="close3D">返回</button>
  </div>
  <div class="s3-controls">
   <div class="s3-buttons">
    <button id="top3D">俯视</button><button id="side3D">侧视</button><button id="reset3D">复位</button>
   </div>
   <div class="s3-buttons">
    <label><input type="checkbox" id="ring3D" checked><i></i>SAM 边界</label>
    <label><input type="checkbox" id="crop3D">仅看圈内</label>
    <label><input type="checkbox" id="relief3D">只看起伏</label>
   </div>
  </div>
  <div id="s3Layers" class="s3-buttons" hidden>
   <label>显示层<select id="layer3D"><option value="both">双层剖切</option><option value="L1">L1 表面</option><option value="L2">L2 界面</option></select></label>
   <label id="window3D">露出 L2<input id="cut3D" type="range" min="0" max="100" value="50"></label>
   <span><i></i> L1　<i class="inner"></i> L2</span>
   <label id="low3DLabel"><input id="low3D" type="checkbox" checked><i class="low"></i>低置信区域</label>
  </div>
  <div class="s3-stage">
   <canvas id="sam3DCanvas" tabindex="0" aria-label="三维表面。方向键旋转，加减键缩放，Home 键复位。"></canvas>
   <div class="s3-zoom"><button id="minus3D" aria-label="缩小">−</button><button id="fit3D" title="适应选区">100%</button><button id="plus3D" aria-label="放大">＋</button></div>
   <div class="s3-note" id="note3D"></div>
  </div>
  <div class="s3-angles">
   <label>方位<input type="range" min="0" max="359" value="30" id="yaw3D"><output id="az3D"></output></label>
   <label>倾角<input type="range" min="0" max="88" value="42" id="pitch3D"><output id="el3D"></output></label>
  </div>
  <small id="hint3D"></small><small>拖动旋转，滚轮缩放，按住 Shift 拖动平移。按实际比例显示估计表面，背面和无有效高度的区域留空。旋转不会修改选区。</small>
 `
 document.body.append(modal)
 const canvas=$('sam3DCanvas'),g=canvas.getContext('2d')
 const rad=Math.PI/180
 let model=null,yaw=30,pitch=42,zoom=1,dx=0,dy=0,gesture=null,ticket=0,settle=0
 // Coordinates in µm, X right and Y up. Imaging depth increases away from
 // the viewer. Translate the rotation centre to the middle of the SAM.
 function modelOf(frame){
  const {W,H,L,s,dz,layers}=frame
  const paired=!!layers?.L1&&!!layers?.L2
  const ids=paired?['L1','L2']:['L1']
  const surfaces=[],vertices=[]
  let min=Infinity,max=-Infinity
  for(const id of ids){
   const current=paired?layers[id]:frame,offset=paired?(id==='L2'?0:.9):0
   const poly=!paired||id===frame.layer?frame.poly:current.poly||frame.poly
   const mask=scanPoly(frame,poly),{ht,signal,confidence}=current
   let count=0
   for(let j=0;j<ht.length;j++)if(mask[j]&&ht[j]>=0&&ht[j]<L-1){
    const z=ht[j]*dz-offset
    min=Math.min(min,z);max=Math.max(max,z);count++
   }
   if(!count)continue
   vertices.push(...poly)
   surfaces.push({id,offset,f:{W,H,L,s,dz,ht,signal,poly,confidence},mask,meshes:new Map()})
  }
  if(!surfaces.length)throw Error('圈内缺少有效的表面高度。请检查选区和 Z 轴方向。')
  const mid=(min+max)/2,b=boundsOf(vertices)
  for(const item of surfaces)Object.assign(item,{mid,b})
  const span=Math.max(b.w*s,b.h*s,max-min)
  return {surfaces,paired,b,span,buffers:[]}
 }
 function grid(m,fast){
  const {f:{W,H,L,s,ht,dz},b,mid}=m
  // Sampling density affects geometry only. The fragment shader below
  // always reads the active projection at native XY resolution.
  const step=Math.max(1,Math.ceil(Math.max(W,H)/(fast?152:384)))
  if(m.meshes.has(step))return m.meshes.get(step)
  const cols=Math.floor((W-1)/step)+1,rows=Math.floor((H-1)/step)+1,n=cols*rows
  const arr=()=>new Float32Array(n)
  const x=arr(),y=arr(),z=arr(),nx=arr(),ny=arr(),nz=arr()
  for(let i=0;i<n;i++){
   const u=i%cols*step,v=(i/cols|0)*step,k=u+v*W
   if(!(ht[k]>=0&&ht[k]<L-1)){z[i]=NaN;continue}
   x[i]=(u-b.cx)*s;y[i]=(b.cy-v)*s;z[i]=mid-ht[k]*dz+m.offset
   const a=(ht[k+(u<W-1?1:0)]-ht[k-(u>0?1:0)])*dz/(2*s)
   const c=(ht[k-(v>0?W:0)]-ht[k+(v<H-1?W:0)])*dz/(2*s)
   const r=1/Math.sqrt(1+a*a+c*c)
   nx[i]=a*r;ny[i]=c*r;nz[i]=r
  }
  const mesh={step,cols,rows,x,y,z,nx,ny,nz,sx:arr(),sy:arr(),sz:arr(),light:arr()}
  m.meshes.set(step,mesh)
  return mesh
 }
 function render(fast){
  if(!modal.open||!model)return
  const {surfaces,span,b,paired}=model
  const cw=canvas.clientWidth,ch=canvas.clientHeight
  if(!cw||!ch)return
  const d=Math.min(Math.max(devicePixelRatio||1,1.3),Math.sqrt((fast?270000:1450000)/(cw*ch)))
  const w=Math.round(cw*d),h=Math.round(ch*d)
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
  const slot=fast?0:1
  if(model.buffers[slot]?.frame.width!==w||model.buffers[slot]?.frame.height!==h)
   model.buffers[slot]={frame:g.createImageData(w,h),depth:new Float32Array(w*h)}
  const {frame,depth}=model.buffers[slot],pixels=frame.data
  pixels.fill(0);depth.fill(-Infinity)
  const scale=.77*Math.min(w,h)/span*zoom,ox=w/2+dx*d,oy=h/2+dy*d
  const ca=Math.cos(yaw*rad),sa=Math.sin(yaw*rad),cp=Math.cos(pitch*rad),sp=Math.sin(pitch*rad)
  const relief=$('relief3D').checked,crop=$('crop3D').checked,ring=$('ring3D').checked
  const selected=paired?$('layer3D').value:'L1'
  const cut=(+$('cut3D').value/100-.5)*(Math.abs(sa)*b.w+Math.abs(ca)*b.h)
  const visible=surfaces.filter(item=>selected==='both'||item.id===selected)
  function drawSurface(item){
   const {f:{W,H,L,ht,signal,confidence,poly},mask,id}=item
   const {cols,rows,step,x,y,z,nx,ny,nz,sx,sy,sz,light}=grid(item,fast)
   // Discard only the near side of L1, without offsetting either surface.
   const inner=id==='L2',section=selected==='both'&&!inner,mark=inner&&$('low3D').checked
   const clipped=(u,v)=>section&&(sa*(u-b.cx)+ca*(b.cy-v)<cut)
   for(let i=0;i<x.length;i++){
    const up=sa*x[i]+ca*y[i],ax=ca*nx[i]-sa*ny[i],ay=sa*nx[i]+ca*ny[i]
    sx[i]=ox+scale*(ca*x[i]-sa*y[i])
    sy[i]=oy-scale*(cp*up+sp*z[i])
    sz[i]=cp*z[i]-sp*up
    const n=.72*(cp*nz[i]-sp*ay)+.52*(cp*ay+sp*nz[i])-.45*ax
    light[i]=Math.max(.05,Math.min(1,.24+.75*n))
   }
   // Project each front-facing triangle. Barycentric interpolation supplies
   // the physical depth, source texture coordinates and smooth shading.
   function triangle(a,b,c,u,v,upper){
    const ax=sx[a],ay=sy[a],az=sz[a]
    const bx=sx[b]-ax,by=sy[b]-ay,cx=sx[c]-ax,cy=sy[c]-ay
    const det=bx*cy-by*cx
    if(!(det>1e-6))return
    const left=Math.max(0,Math.ceil(Math.min(ax,sx[b],sx[c])-.5)),right=Math.min(w-1,Math.floor(Math.max(ax,sx[b],sx[c])-.5))
    const top=Math.max(0,Math.ceil(Math.min(ay,sy[b],sy[c])-.5)),bottom=Math.min(h-1,Math.floor(Math.max(ay,sy[b],sy[c])-.5))
    if(left>right||top>bottom)return
    const bz=sz[b]-az,cz=sz[c]-az
    for(let row=top;row<=bottom;row++)for(let col=left;col<=right;col++){
     const pu=col+.5-ax,pv=row+.5-ay
     const t=(pu*cy-pv*cx)/det,q=(pv*bx-pu*by)/det
     if(t<-.00001||q<-.00001||t+q>1.00001)continue
     const i=row*w+col,dist=az+bz*t+cz*q
     if(dist<=depth[i])continue
     const aX=Math.max(0,Math.min(W-1.00001,u+step*(upper?t+q:t))),aY=Math.max(0,Math.min(H-1.00001,v+step*(upper?q:t+q)))
     const index=Math.round(aX)+Math.round(aY)*W
     if(clipped(aX,aY)||paired&&!(ht[index]>=0&&ht[index]<L-1))continue
     const inside=mask[index]
     if(crop&&!inside)continue
     depth[i]=dist
     const k=i*4,l=light[a]*(1-t-q)+light[b]*t+light[c]*q
     const fade=inside||!ring?1:.65
     if(relief){
      pixels[k]=(32+l*157)*fade;pixels[k+1]=(52+l*176)*fade;pixels[k+2]=(56+l*166)*fade
     }else{
      const j=(aY|0)*W+(aX|0),du=aX%1,dv=aY%1
      const val=(1-dv)*(signal[j]*(1-du)+signal[j+1]*du)+dv*(signal[j+W]*(1-du)+signal[j+W+1]*du)
      const tint=(val*(.54+.5*l)+10*l)*fade
      pixels[k]=tint*.93;pixels[k+1]=tint+6;pixels[k+2]=tint+7
     }
     if(inner){
      if(mark&&confidence?.[index]<128){
       pixels[k]=pixels[k]*.55+114;pixels[k+1]=pixels[k+1]*.55+66;pixels[k+2]=pixels[k+2]*.55+11
      }else{
       pixels[k]*=.78;pixels[k+1]*=.95;pixels[k+2]=pixels[k+2]*1.16+16
      }
     }
     pixels[k+3]=255
    }
   }
   for(let row=0;row<rows-1;row++)for(let col=0;col<cols-1;col++){
    const a=row*cols+col,v=a+cols
    triangle(a,a+1,v+1,col*step,row*step,true)
    triangle(a,v+1,v,col*step,row*step,false)
   }
   // The ring follows the same triangulation, including edited non-circular
   // selections. A depth check prevents the hidden far rim showing through.
   return ()=>{
    let start=true
    g.beginPath()
    for(let k=0;k<poly.length;k++){
     const [x0,y0]=poly[k],[x1,y1]=poly[(k+1)%poly.length]
     const n=Math.max(1,Math.ceil(Math.hypot(x1-x0,y1-y0)*2))
     for(let j=0;j<=n;j++){
      const u=(x0+j*(x1-x0)/n)/step,v=(y0+j*(y1-y0)/n)/step
      if(u>=cols-1||v>=rows-1||u<0||v<0||clipped(u*step,v*step)){start=true;continue}
      const a=(v|0)*cols+(u|0),b=a+(u%1>v%1?1:cols),c=a+cols+1
      const t=Math.abs(u%1-v%1),q=Math.min(u%1,v%1),r=1-t-q
      const px=sx[a]*r+sx[b]*t+sx[c]*q,py=sy[a]*r+sy[b]*t+sy[c]*q
      const pz=sz[a]*r+sz[b]*t+sz[c]*q
      const face=(sx[b]-sx[a])*(sy[c]-sy[a])-(sy[b]-sy[a])*(sx[c]-sx[a])
      if(!(px>=0&&px<w&&py>=0&&py<h)||face*(u%1>v%1?1:-1)<=0||
         depth[(py|0)*w+(px|0)]>pz+.18+1.2/scale){start=true;continue}
      if(start)g.moveTo(px,py)
      else g.lineTo(px,py)
      start=false
     }
    }
    g.lineJoin=g.lineCap='round'
    g.strokeStyle='#04292d';g.lineWidth=d*4;g.stroke()
    g.strokeStyle=inner?'#76b9ff':'#31ffde';g.lineWidth=d*2;g.stroke()
   }
  }
  const boundaries=visible.map(drawSurface)
  g.putImageData(frame,0,0)
  if(ring)for(const drawBoundary of boundaries)drawBoundary()
  g.save();g.scale(d,d)
  g.textAlign='center';g.textBaseline='middle';g.font='600 12px system-ui'
  const measure=[.1,.2,.5,1,2,5,10,20,50,100,200,500].filter(n=>n*scale<.19*w).at(-1)||.1
  const len=measure*scale/d
  g.fillStyle='#041b21c9';g.fillRect(12,ch-52,Math.max(50,len)+20,40)
  g.fillStyle='white';g.fillText(measure+' µm',22+Math.max(50,len)/2,ch-39)
  g.fillRect(22+(Math.max(50,len)-len)/2,ch-25,len,2)
  g.translate(cw-55,ch-55)
  g.beginPath();g.arc(0,0,46,0,Math.PI*2);g.fillStyle='#041b21ad';g.fill()
  // Project the same axes as the mesh. If Y and Z coincide in a
  // meridional view, offset the text rather than offsetting the axes.
  const labels=[]
  for(const [a,b,label,color] of [[ca,-sa*cp,'X','#ffbb7b'],[-sa,-ca*cp,'Y','#7aeee2'],[0,-sp,'Z','#b8d8ff']]){
   if(Math.hypot(a,b)<.29)continue
   g.beginPath();g.moveTo(0,0);g.lineTo(a*26,b*26);g.strokeStyle=g.fillStyle=color;g.lineWidth=2;g.stroke()
   let u=a*35,v=b*35
   if(labels.some(([x,y])=>Math.hypot(u-x,v-y)<16))u+=u>0?-16:16
   labels.push([u,v]);g.fillText(label,u,v)
  }
  g.restore()
 }
 function paintView(fast=false){
  clearTimeout(settle)
  if(ticket)cancelAnimationFrame(ticket)
  ticket=requestAnimationFrame(()=>{ticket=0;render(fast)})
  if(fast)settle=setTimeout(()=>paintView(),145)
  $('yaw3D').value=Math.round(yaw)%360;$('pitch3D').value=Math.round(pitch)
  $('az3D').value=$('yaw3D').value+'°';$('el3D').value=$('pitch3D').value+'°'
  $('fit3D').textContent=Math.round(zoom*100)+'%'
  const dual=model?.paired,id=dual?$('layer3D').value:'L1'
  $('window3D').hidden=id!=='both';$('low3DLabel').hidden=id==='L1'
  $('hint3D').textContent=id==='both'?'剖切暂时隐藏部分 L1，保留两层的实际间距。':dual&&model.surfaces.length<2?'部分层缺少有效高度，仅显示可用层。':''
  $('note3D').textContent=dual?(id==='both'?'L1 + L2':id)+' · '+($('relief3D').checked?'起伏':'投影'):$('relief3D').checked?'表面明暗':'荧光投影 2–4 µm'
 }
 function angle(a,e,fast){
  yaw=(a%360+360)%360;pitch=clip(e,0,88);paintView(fast)
 }
 function scaleBy(factor,x=0,y=0,fast=false){
  const next=clip(zoom*factor,.25,5)
  dx=x-(x-dx)*next/zoom;dy=y-(y-dy)*next/zoom
  zoom=next;paintView(fast)
 }
 function fit(){dx=dy=0;zoom=1;paintView()}
 function reset(){yaw=30;pitch=42;fit()}
 const open=()=>attempt(async()=>{
  const f=frames[active]
  if(phase==='sam'&&!f.layers?.L2)await applyNoise(f)
  model=modelOf(f)
  $('s3Layers').hidden=!model.paired
  $('layer3D').value=model.surfaces.length>1?'both':model.surfaces[0].id
  for(const option of $('layer3D').options)option.disabled=option.value==='both'?model.surfaces.length<2:!model.surfaces.some(m=>m.id===option.value)
  $('cut3D').value=50;$('low3D').checked=true
  $('close3D').textContent=phase==='sam'?'返回选区':'返回复核'
  $('title3D').textContent=tname(active)+'　SAM 三维表面'
  const radii=model.surfaces.map(m=>(model.paired?m.id+' ':'')+(Math.sqrt(polyArea(m.f.poly)/Math.PI)*f.s).toFixed(1)+' µm')
  $('meta3D').textContent='选区等效半径 '+radii.join(' / ')+'  ·  XY '+(+f.s.toFixed(3))+' µm  ·  Z '+(+f.dz.toFixed(3))+' µm'
  $('ring3D').checked=true;$('crop3D').checked=$('relief3D').checked=false
  modal.showModal();canvas.focus({preventScroll:true});reset()
 })
 $('view3D').onclick=open
 $('layer3D').onchange=$('low3D').onchange=()=>paintView()
 $('cut3D').oninput=()=>paintView(true)
 $('close3D').onclick=()=>modal.close()
 modal.onclose=()=>{
  clearTimeout(settle);cancelAnimationFrame(ticket);ticket=0;model=gesture=null;canvas.width=canvas.height=1
 }
 $('top3D').onclick=()=>angle(0,0)
 $('side3D').onclick=()=>angle(yaw,82)
 $('reset3D').onclick=reset;$('fit3D').onclick=fit
 $('minus3D').onclick=()=>scaleBy(1/1.25);$('plus3D').onclick=()=>scaleBy(1.25)
 for(const id of ['ring3D','crop3D','relief3D'])$(id).onchange=()=>paintView()
 for(const id of ['yaw3D','pitch3D'])$(id).oninput=()=>angle(+$('yaw3D').value,+$('pitch3D').value,true)
 canvas.oncontextmenu=e=>e.preventDefault()
 canvas.onwheel=e=>{e.preventDefault();scaleBy(Math.exp(clip(-e.deltaY*.002,-.4,.4)),e.offsetX-canvas.clientWidth/2,e.offsetY-canvas.clientHeight/2,true)}
 canvas.onpointerdown=e=>{
  if(gesture)return
  canvas.focus({preventScroll:true});canvas.setPointerCapture(e.pointerId)
  gesture={id:e.pointerId,x:e.clientX,y:e.clientY,pan:e.shiftKey||e.button===2,dx,dy,yaw,pitch}
 }
 canvas.onpointermove=e=>{
  const p=gesture
  if(!p||p.id!==e.pointerId)return
  const u=e.clientX-p.x,v=e.clientY-p.y
  if(p.pan){dx=p.dx+u;dy=p.dy+v;paintView(true)}
  else angle(p.yaw+u*.48,p.pitch-v*.34,true)
 }
 canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>{
  if(gesture?.id===e.pointerId){gesture=null;paintView()}
 }
 canvas.onkeydown=e=>{
  const actions={ArrowLeft:()=>angle(yaw-5,pitch),ArrowRight:()=>angle(yaw+5,pitch),ArrowUp:()=>angle(yaw,pitch-5),ArrowDown:()=>angle(yaw,pitch+5),Home:reset,'-':()=>scaleBy(.8),'+':()=>scaleBy(1.25),'=':()=>scaleBy(1.25)}
  if(Object.hasOwn(actions,e.key)){e.preventDefault();actions[e.key]()}
 }
 new ResizeObserver(()=>{if(modal.open&&model)paintView()}).observe(canvas)
 return open
})()
