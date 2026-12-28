// Inspection overlays are in image coordinates, the same frame as the worker.
let showRaw=false,checkCursor={}
function profileSummary(f){
 const info=f.domeInfo
 if(info?.method==='manual-radius')return '采用手填半径，请沿剖面核对。'
 if(info?.method!=='valley')return '未找到足够的回升点，已用备用范围。请核对选区。'
 return '自动选区参考了 '+Math.round(info.coverage*100)+'% 方向的谷底，其余方向由邻近轮廓估计。'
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
let profileDraft=null,profileOrigin=null
$('profileBtn').onclick=()=>attempt(async()=>{
 const f=frames[active]
 await applyNoise(f)
 profileDraft=f.poly
 const b=boundsOf(f.poly)
 profileOrigin=f.domeInfo?.method==='valley'?[f.domeInfo.peakX,f.domeInfo.peakY]:[b.cx,b.cy]
 $('profileTitle').textContent=tname(active)+'　表面侧视图'
 $('surfaceCheck').showModal()
 drawProfile()
})
$('closeProfile').onclick=()=>$('surfaceCheck').close()
$('acceptProfile').onclick=()=>{
 const f=frames[active]
 if(profileDraft!==f.poly)recordSAM(f,{poly:profileDraft})
 $('surfaceCheck').close()
 tell('已采用侧面调整，可继续拖动白点或撤销。')
}
$('slopeAngle').oninput=drawProfile
function drawProfile(){
 const f=frames[active],{W,H,s,dz,ht,L,domeInfo:info}=f,poly=profileDraft,b=boundsOf(poly)
 $('acceptProfile').hidden=f.poly===poly
 $('closeProfile').textContent=f.poly===poly?'返回':'放弃调整'
 const through=info?.method==='valley'
 const [cx,cy]=profileOrigin
 const angle=+$('slopeAngle').value*Math.PI/180,dx=Math.cos(angle),dy=Math.sin(angle)
 $('profileAngle').value=$('slopeAngle').value+'°'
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
 a.drawImage(f.img,-.5,-.5);path(a,poly,true);a.strokeStyle='#20f5db';a.lineWidth=2.3/k;a.stroke()
 path(a,[-span,span].map(t=>[cx+dx*t,cy+dy*t]));a.strokeStyle='white';a.lineWidth=2/k;a.stroke()
 spot(a,[cx,cy],5.5/k,'#ffc451','#2f2014')
 for(const t of intersections)spot(a,[cx+dx*t,cy+dy*t],6/k,'#1effd7','#053c38')
 a.restore()
 a.font='bold 22px sans-serif';a.textAlign='center'
 for(const dir of [-1,1]){
  const t=dir*span*.91,x=map.width/2+t*dx*k,y=map.height/2+t*dy*k
  spot(a,[x,y],16,'#112c34');a.fillStyle='white';a.fillText(dir<0?'A':'B',x,y+7)
 }
 const px=t=>[cx+t*dx,cy+t*dy]
 const data=[]
 for(let i=-400;i<=400;i++){
  const t=i*span/400,[x,y]=px(t)
  if(x<0||y<0||x>=W-1||y>=H-1){data.push(null);continue}
  const j=Math.floor(y)*W+Math.floor(x),u=x%1,v=y%1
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
  path(g,[[X(t),69],[X(t),400]]);g.strokeStyle=t===0?'#d48b08':'#07b79f';g.stroke()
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
 plot.onclick=e=>{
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
 $('profileNote').textContent='黄点为'+(through?'自动估计的顶部':'当前选区外框中心')+'。曲线来自当前投影的表面高度估计，缺少有效信号处留空。'+(intersections.length===2?'':'这条剖面与选区有 '+intersections.length+' 个交点，请检查范围。')
}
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
   row.flags=[...new Set([...old.flags.filter(t=>t!=='三维质心投影在圈外'),...row.flags])]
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
 $('nextFlag').hidden=!flags;$('nextFlag').textContent='逐个查看 '+flags+' 格提示'
 $('qualityInfo').textContent=tname(active)+' · '+(g.meshStats?.junctions||0)+' 处交汇已补齐。'+(n?'粉色斜纹处未计入，请核查。':'请核对边缘是否漏格。')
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
 mode('inspect');selectCell(active,list[k%list.length].id,true)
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
