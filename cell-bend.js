// Move a short arc on the same even-vertex triangular lattice as makeMesh.
// Only numbered anchors and signed steps vary per suggestion. The actual wall,
// its two labels and arclength are reconstructed locally from the live labels.
function bendCellLabels(im,labels,spec,{mask}={}){
 const {W,H,quality}=im,{id,points,moves,stepPx}=spec||{}
 function check(ok,message){if(!ok)throw Error(message)}
 const bad='局部边界参数无效，请重新选择目标细胞。'
 check(labels?.length===W*H&&(!mask||mask.length===W*H)&&Number.isSafeInteger(id)&&id>0&&stepPx===2,bad)
 const count=12
 check(Array.isArray(points)&&points.length===count&&Array.isArray(moves)&&moves.length>=1&&moves.length<=4,bad)
 const anchors=new Set()
 for(const m of moves){
  check(Number.isInteger(m?.point)&&m.point>=1&&m.point<=count&&!anchors.has(m.point)&&
    Number.isInteger(m.steps)&&m.steps!==0&&Math.abs(m.steps)<=3,bad)
  anchors.add(m.point)
 }
 check(moves.some(a=>moves.every(b=>(b.point-a.point+count)%count<4)),'请仅修改同一段连续的局部边界。')
 const {group,disk,inside}=editLattice(im)
 const region=group(labels,new Set([id])).get(id)
 check(region?.length&&disk(region),'目标细胞轮廓缺失或不闭合，请重新分割。')
 const wall=skippedOutline(region,W)
 check(wall&&wall.length>=6,'当前细胞太小，无法微调局部边界。')
 // Each boundary vertex is the midpoint of a coarse lattice edge. Its
 // non-target endpoint identifies the opposite cell, even near a junction.
 const edges=[]
 let length=0
 for(let k=0;k<wall.length;k++){
  const [x,y]=wall[k],[u,v]=wall[(k+1)%wall.length],dx=u-x,dy=v-y,len=Math.hypot(dx,dy)
  const j=y*W+x,delta=x%2+(y%2)*W
  const outside=labels[j-delta]===id?labels[j+delta]:labels[j-delta]
  edges.push({x,y,dx,dy,len,start:length,outside})
  length+=len
 }
 const spacing=length/count
 function closest(x,y){
  let d2=Infinity,along=0,edge=0,frac=0
  for(let i=0;i<edges.length;i++){
   const e=edges[i],a=x-e.x,b=y-e.y
   const t=Math.min(1,Math.max(0,(a*e.dx+b*e.dy)/(e.len*e.len)))
   const ds=(a-t*e.dx)**2+(b-t*e.dy)**2
   if(ds<d2){d2=ds;along=(e.start+t*e.len)/spacing;frac=t;edge=i}
  }
  return {dist:Math.sqrt(d2),along,edge,frac}
 }
 // The mesh parser may reverse the loop or choose a different starting point.
 const circle=x=>Math.abs(x-count*Math.round(x/count))
 const stale='局部锚点与当前细胞边界不一致，请重新判断。'
 const positions=points.map(pt=>{
  check(Array.isArray(pt)&&pt.length===2&&pt.every(Number.isFinite),bad)
  const p=closest(pt[0],pt[1])
  check(p.dist<.1,stale)
  return p.along
 })
 const start=positions[0],sign=circle(positions[1]-start-1)<.1?1:-1
 check(positions.every((s,i)=>circle(s-start-sign*i)*spacing<.15),stale)
 const relative=(s,m)=>circle(s-start-sign*(m.point-1))
 // A compact cosine taper prevents a change to one arc from shifting the
 // opposite side of the cell. The displacement never exceeds the requested
 // peak; multiple consecutive anchors can bend in different directions.
 const support=1.25,reach=3*stepPx,near=new Set()
 for(const e of edges){
  if(!moves.some(m=>relative(e.start/spacing,m)<=support+e.len/spacing))continue
  const r=reach+2
  for(let y=Math.ceil((e.y-r)/2)*2;y<=e.y+r;y+=2)
   for(let x=Math.ceil((e.x-r)/2)*2;x<=e.x+r;x+=2)if(inside(x,y))near.add(y*W+x)
 }
 const proposed=[]
 for(const j of near){
  const p=closest(j%W,Math.floor(j/W))
  if(p.dist>reach)continue
  let weight=0,delta=0
  for(const m of moves){
   const d=relative(p.along,m)
   if(d>=support)continue
   const w=.5+.5*Math.cos(Math.PI*d/support)
   delta+=w*m.steps*stepPx;weight+=w
  }
  delta/=Math.max(1,weight)
  const from=labels[j]
  if(p.dist>Math.abs(delta)+1e-8||(delta<0)!==(from===id))continue
  const a=edges[p.edge].outside,b=edges[(p.edge+1)%edges.length].outside
  if(from!==id&&from!==a&&from!==b)continue
  const to=from===id?(p.frac<.5?a:b):id
  if(from===to||to<0||(mask&&!mask[j])||(quality&&!quality[j]))continue
  proposed.push({j,from,to,dist:p.dist,along:p.along,delta})
 }
 proposed.sort((a,b)=>a.dist-b.dist||Math.abs(b.delta)-Math.abs(a.delta)||a.j-b.j)
 const out=labels.slice(),affected=new Set(),satisfied=new Set()
 const ring=[2,2*W+2,2*W,-2,-2*W-2,-2*W]
 function safe(j,from,to){
  // A simple vertex flip preserves a disk on both sides of the wall.
  // For a triple junction each of the three incident labels must occupy
  // just one run in the link. All three pairwise adjacencies then already
  // occur in the link and survive the flip. This includes the exterior.
  const runs=new Set()
  let previous=out[j+ring[5]]
  for(const offset of ring){
   const v=out[j+offset]
   if(v===previous)continue
   if(runs.has(v))return false
   runs.add(v);previous=v
  }
  return runs.size<=3&&runs.has(from)&&runs.has(to)
 }
 // Sweep out from the original wall. Interior samples can move only after
 // the nearer band; retry skipped vertices when a frontier reaches them.
 let pending=proposed
 for(let pass=0;pass<=reach&&pending.length;pass++){
  const later=[]
  for(const q of pending){
   const {j,from,to,delta,along}=q
   if(!safe(j,from,to)){later.push(q);continue}
   out[j]=to
   if(from)affected.add(from)
   if(to)affected.add(to)
   for(const m of moves)if(delta*m.steps>0&&relative(along,m)<=1)satisfied.add(m.point)
  }
  if(later.length===pending.length)break
  pending=later
 }
 check(affected.has(id)&&satisfied.size===moves.length,'此处网格、邻格或选区边缘不允许这次局部调整，请换一段边界或手动复核。')
 const before=group(labels,affected),after=group(out,affected)
 const area=list=>list.reduce((sum,j)=>sum+(quality?.[j]||1),0)
 for(const k of affected){
  const old=before.get(k),next=after.get(k)
  check(old&&next&&disk(next),'局部调整会破坏细胞 #'+k+' 的闭合轮廓，已停止。')
  const ratio=area(next)/area(old)
  check(ratio>=.70&&ratio<=1.30&&next.length>=.70*old.length&&next.length<=1.30*old.length,
    '局部调整对细胞 #'+k+' 的面积影响超过 30%，请缩小调整幅度。')
 }
 return out
}
