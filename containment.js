// Work on the actual subpixel XY contour read back from the MGXM mesh.
// A concave selection may cut a wall even when both endpoints are inside.
function samContains(poly){
 const eps=1e-8
 const edges=poly.map(([x,y],i)=>{
  const [u,v]=poly[(i+1)%poly.length],dx=u-x,dy=v-y
  return {x,y,u,v,dx,dy,minX:Math.min(x,u),maxX:Math.max(x,u),minY:Math.min(y,v),maxY:Math.max(y,v),length:Math.hypot(dx,dy)}
 }).filter(e=>e.length>eps)
 function inside(x,y){
  let ok=false
  for(const e of edges){
   if(y<e.minY-eps||y>e.maxY+eps||x>e.maxX+eps)continue
   if(x>=e.minX-eps&&Math.abs((x-e.x)*e.dy-(y-e.y)*e.dx)<=eps*e.length)return true
   if((e.y>y)!==(e.v>y)&&x<e.x+(y-e.y)*e.dx/e.dy)ok=!ok
  }
  return ok
 }
 return ring=>{
  if(!ring||ring.length<3||!ring.every(([x,y])=>inside(x,y)))return false
  for(let i=0;i<ring.length;i++){
   const [x,y]=ring[i],[a,b]=ring[(i+1)%ring.length],dx=a-x,dy=b-y
   const minX=Math.min(x,a),maxX=Math.max(x,a),minY=Math.min(y,b),maxY=Math.max(y,b)
   let cuts=null
   for(const e of edges){
    if(maxX<e.minX||minX>e.maxX||maxY<e.minY||minY>e.maxY)continue
    const den=dx*e.dy-dy*e.dx
    if(Math.abs(den)<1e-12)continue
    const t=((e.x-x)*e.dy-(e.y-y)*e.dx)/den
    if(t<=0||t>=1)continue
    const u=((e.x-x)*dy-(e.y-y)*dx)/den
    if(u>=-eps&&u<=1+eps)(cuts??=[0,1]).push(t)
   }
   if(cuts){
    cuts.sort((a,b)=>a-b)
    for(let j=1;j<cuts.length;j++){
     const t=(cuts[j-1]+cuts[j])*.5
     if(!inside(x+dx*t,y+dy*t))return false
    }
   }
  }
  return true
 }
}
function checkedMesh(im,seg,poly,automatic){
 const contains=samContains(poly)
 let removed=0
 // Deleting cells changes the set of junctions for the next smoothing
 // pass. Rebuild until the remaining contours also pass containment.
 while(true){
  must(seg.cells.length>=10,'SAM 内完整细胞不足 10 格。请检查投影方向，或扩大选区后再试。')
  const mesh=makeMesh(im,seg),rows=parseMesh(mesh,im)
  const outside=rows.filter(r=>!contains(r.xy))
  if(!outside.length){
   seg.pockets=checkVoids(im,seg,poly).filter(p=>contains(p.xy))
   seg.dropped=(seg.dropped||[]).filter(p=>contains(p.xy))
   if(automatic)seg.segStats={...seg.segStats,excluded:removed,pending:seg.dropped.length}
   for(const r of rows)if(r.area<7){
    const c=seg.cells[r.id-1]
    c.flags=[...new Set([...(c.flags||[]),'偏小'])]
   }
   return {seg,mesh,rows,W:im.W}
  }
  must(automatic,'修改后有细胞边界超出 SAM，未应用。请把整格留在白色虚线内，或返回调整选区。')
  const keep=seg.labels.slice()
  for(const r of outside)for(const j of seg.cells[r.id-1].list)keep[j]=0
  removed+=outside.length
  must(seg.cells.length-outside.length>=10,'SAM 内完整细胞不足 10 格。请检查投影方向，或扩大选区后再试。')
  const next=packLabels(im,keep)
  for(const c of next.cells)c.flags=seg.cells[c.sourceId-1].flags
  seg={...next,dropped:seg.dropped,segStats:seg.segStats}
 }
}
