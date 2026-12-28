// Pixel-space geometry for the local boundary tool. Start near 12 o'clock,
// number clockwise and keep a parameter for every original vertex.
function outlineRing(poly,count){
 if(!Array.isArray(poly)||poly.length<4||!poly.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)))throw Error('没有完整的可用边界。')
 const len=poly.length,{cx}=boundsOf(poly)
 let area=0,start=0
 for(let i=0;i<len;i++){
  const [x,y]=poly[i],[u,v]=poly[(i+1)%len]
  area+=x*v-u*y
  if(y<poly[start][1]||(y===poly[start][1]&&Math.abs(x-cx)<Math.abs(poly[start][0]-cx)))start=i
 }
 if(!area)throw Error('边界面积为零。')
 const index=k=>(start+(area>0?k:-k)+2*len)%len
 const dist=[0],coord=[]
 for(let k=0;k<len;k++){
  const [x,y]=poly[index(k)],[u,v]=poly[index(k+1)]
  dist.push(dist[k]+Math.hypot(x-u,y-v))
 }
 const length=dist[len],unit=length/count
 const at=u=>{
  const d=((u%count+count)%count)*unit
  let k=0
  while(k<len-1&&dist[k+1]<=d)k++
  const a=poly[index(k)],b=poly[index(k+1)],t=(d-dist[k])/(dist[k+1]-dist[k]||1)
  return a.map((x,m)=>x+(b[m]-x)*t)
 }
 const normal=u=>{
  const [a,b]=at(u-.38),[x,y]=at(u+.38),l=Math.hypot(x-a,y-b)
  if(l<1e-6)throw Error('这一段轮廓过于狭窄。')
  return [(y-b)/l,(a-x)/l]
 }
 for(let k=0;k<len;k++)coord[index(k)]=dist[k]/unit
 const points=Array.from({length:count},(_,k)=>at(k)),normals=points.map((_,k)=>normal(k))
 return {points,normals,coord,normal,unit}
}
function checkOutlineMoves(moves,count){
 const allowed=count===20?6:4
 if(!Array.isArray(moves)||moves.length<1||moves.length>4||
    moves.some(m=>!Number.isInteger(m?.point)||m.point<1||m.point>count||![-3,-2,-1,1,2,3].includes(m.steps))||
    new Set(moves.map(m=>m.point)).size!==moves.length||
    !moves.some(m=>moves.every(v=>(v.point-m.point+count)%count<allowed)))
  throw Error('局部调整超出本次允许的点位或步长。')
}
function simpleOutline(poly){
 const cross=(a,b,p)=>(b[0]-a[0])*(p[1]-a[1])-(p[0]-a[0])*(b[1]-a[1])
 const overlaps=(a,b,c,d)=>Math.max(a,b)+1e-7>=Math.min(c,d)&&Math.max(c,d)+1e-7>=Math.min(a,b)
 for(let i=0;i<poly.length;i++){
  const a=poly[i],b=poly[(i+1)%poly.length]
  if(Math.hypot(a[0]-b[0],a[1]-b[1])<.1)return false
  for(let j=i+2;j<poly.length;j++){
   if(!i&&j===poly.length-1)continue
   const c=poly[j],d=poly[(j+1)%poly.length]
   if(overlaps(a[0],b[0],c[0],d[0])&&overlaps(a[1],b[1],c[1],d[1])&&
    cross(a,b,c)*cross(a,b,d)<=0&&cross(c,d,a)*cross(c,d,b)<=0)return false
  }
 }
 return true
}
function bendSAM(f,moves,stepPx){
 checkOutlineMoves(moves,20)
 const poly=f.poly,ring=outlineRing(poly,20)
 if(!Number.isFinite(stepPx)||stepPx<=0||stepPx*f.s>2.001)throw Error('选区步长不正确。')
 // Taper smoothly to zero within 1.4 anchor intervals. The rest of the
 // original polygon is retained byte for byte, including its vertex order.
 let moved=0
 const result=poly.map(([x,y],i)=>{
  const u=ring.coord[i]
  let sum=0,total=0
  for(const m of moves){
   const delta=Math.abs(u-(m.point-1)),d=Math.min(delta,20-delta)
   if(d>=1.4)continue
   const weight=.5+.5*Math.cos(Math.PI*d/1.4)
   sum+=m.steps*weight;total+=weight
  }
  const shift=stepPx*sum/Math.max(1,total)
  if(Math.abs(shift)<.01)return [x,y]
  moved++
  const [nx,ny]=ring.normal(u),a=x+shift*nx,b=y+shift*ny
  if(a<2||b<2||a>f.W-3||b>f.H-3)throw Error('局部调整超出原图，已保留原线。')
  return [a,b]
 })
 if(!moved||moved>poly.length*.5||!validPoly(result)||!simpleOutline(result)||Math.abs(polyArea(result)/polyArea(poly)-1)>.15)
  throw Error('局部调整会造成轮廓交叉或改变过大，已保留原线。')
 return result
}
