// Corrections operate on the even vertices of the same triangular lattice used by makeMesh.
// A disk on this lattice has one connected component and Euler characteristic one.
function editLattice(im){
 const {W,H}=im,dirs=[2,-2,2*W,-2*W,2*W+2,-2*W-2]
 const inside=(x,y)=>x>=2&&y>=2&&x<W-2&&y<H-2
 function components(list){
  let pending=new Set(list),parts=[]
  for(let first of pending){
   const cells=[first];pending.delete(first)
   for(let j=0;j<cells.length;j++)for(let u of dirs)if(pending.delete(cells[j]+u))cells.push(cells[j]+u)
   parts.push(cells)
  }
  return parts.sort((a,b)=>b.length-a.length)
 }
 function disk(list){
  const included=new Set(list)
  let chi=0
  for(let j of list){
   const a=+included.has(j+2),b=+included.has(j+2*W),c=+included.has(j+2*W+2)
   chi+=1-a-b-c+a*c+b*c
  }
  return chi===1&&components(list).length===1
 }
 function group(labels,only){
  const map=new Map()
  for(let y=2;y<H-2;y+=2)for(let x=2;x<W-2;x+=2){
   const j=y*W+x,id=labels[j]
   if(id>0&&(!only||only.has(id))){
    if(!map.has(id))map.set(id,[])
    map.get(id).push(j)
   }
  }
  return map
 }
 return {dirs,inside,components,disk,group}
}

function packLabels(im,labels){
 const {W,H,s,quality}=im,{group,disk}=editLattice(im)
 const byId=group(labels),packed=new Int32Array(W*H),cells=[]
 let xmin=W,ymin=H,xmax=0,ymax=0
 if(!byId.size)throw Error('没有可导出的细胞。请重新选择范围并分割。')
 for(let id of [...byId.keys()].sort((a,b)=>a-b)){
  const list=byId.get(id)
  if(!disk(list))throw Error('细胞 #'+id+' 存在内孔或不相连的部分，请重新勾画。')
  let xs=0,ys=0,area=0
  for(let j of list){
   let x=j%W,y=j/W|0
   xmin=Math.min(xmin,x);xmax=Math.max(xmax,x);ymin=Math.min(ymin,y);ymax=Math.max(ymax,y)
   xs+=x;ys+=y;area+=quality?.[j]||1
   packed[j]=cells.length+1
  }
  cells.push({xs:xs/list.length,ys:ys/list.length,list,area:area*4*s*s,sourceId:id})
 }
 return {labels:packed,cells,xmin:xmin-2,xmax:xmax+2,ymin:ymin-2,ymax:ymax+2}
}

function correct(im,labels,mode,points,opts={}){
 const {W,H,s,signal,quality}=im
 const {dirs,inside,components,disk,group}=editLattice(im)
 const clamp=(v,a,b)=>Math.max(a,Math.min(v,b)),norm=Math.hypot
 const at=(x,y)=>Math.round(y/2)*2*W+Math.round(x/2)*2
 const xy=j=>[j%W,Math.floor(j/W)]
 const out=labels.slice(),affected=new Set()
 const area=list=>list.reduce((a,j)=>a+(quality?.[j]||1)*4*s*s,0)
 const check=(ok,msg)=>{if(!ok)throw Error(msg)}
 const change=(j,id)=>{if(id!==out[j]){affected.add(id);affected.add(out[j]);out[j]=id}}
 const source=group(labels),next=Math.max(0,...source.keys())+1
 const hasMembrane=!!signal
 const minArea=Math.max(1.2,10*s*s)
 function pick([x,y]){
  check(inside(x,y),'请点在图像内。')
  let id=labels[at(x,y)]
  check(id>0,'请点在已有细胞内。漏分的细胞可以用轮廓工具补上。')
  return id
 }
 check(Array.isArray(points)&&points.length&&points.every(q=>Number.isFinite(q[0])&&Number.isFinite(q[1])),'请先选择要修正的细胞。')
 // Arclength sampling keeps pen speed and mouse event frequency out of the energy.
 function sample(closed,spacing,vertices=points){
  const path=vertices.slice()
  if(closed)path.push(vertices[0])
  let sums=[0],total=0
  for(let i=1;i<path.length;i++){
   total+=norm(path[i][0]-path[i-1][0],path[i][1]-path[i-1][1])
   sums.push(total)
  }
  check(total>=Math.max(4,1.3/s),'线段太短，请重新画一笔。')
  const n=clamp(Math.ceil(total/spacing),closed?12:4,800),line=[]
  let j=1
  for(let i=0;i<=(closed?n-1:n);i++){
   let d=total*i/n
   while(j<sums.length-1&&sums[j]<=d)j++
   let t=clamp((d-sums[j-1])/(sums[j]-sums[j-1]||1),0,1)
   line.push([0,1].map(k=>path[j-1][k]*(1-t)+path[j][k]*t))
  }
  return line
 }
 // Closed, discrete active contour. Optimize displacement along stroke normals,
 // favoring bright ridges over bright uniform patches. The first and last samples
 // pay the same smoothness cost as all other pairs.
 function snap(line){
  check(hasMembrane,'没有可用的细胞壁信号。')
  const n=line.length,r=clamp(Math.round(.98/s),2,11),m=2*r+1
  const intensity=(x,y)=>signal[clamp(Math.round(y),0,H-1)*W+clamp(Math.round(x),0,W-1)]
  const candidates=line.map(([x,y],i)=>{
   let [x0,y0]=line[(i+n-2)%n],[x1,y1]=line[(i+2)%n]
   let l=norm(x1-x0,y1-y0)||1,nx=(y0-y1)/l,ny=(x1-x0)/l
   let q=d=>intensity(x+d*nx,y+d*ny),step=Math.max(2,.48/s)
   return Array.from({length:m},(_,k)=>{
    let d=k-r,v=q(d),ridge=v-(q(d-step)+q(d+step))*.5
    return {x:x+nx*d,y:y+ny*d,cost:24*(d/r)**2-.7*v-.6*ridge}
   })
  })
  let best=Infinity,path=null
  const penalty=9*(.21/s)**-2
  for(let first=0;first<m;first++){
   const prev=new Float64Array(m).fill(Infinity),buf=new Float64Array(m),links=new Uint8Array(n*m)
   prev[first]=candidates[0][first].cost
   for(let i=1;i<n;i++){
    for(let a=0;a<m;a++){
     let low=Infinity
     for(let b=0;b<m;b++){
      const cost=prev[b]+penalty*(a-b)**2
      if(cost<low){low=cost;links[i*m+a]=b}
     }
     buf[a]=low+candidates[i][a].cost
    }
    prev.set(buf)
   }
   for(let end=0;end<m;end++){
    let cost=prev[end]+penalty*(end-first)**2
    if(cost>=best)continue
    best=cost;path=[]
    for(let i=n-1,k=end;i>=0;k=links[i*m+k],i--){
     let p=candidates[i][k];path.push([p.x,p.y])
    }
   }
  }
  return path
 }
 function draw(refined=null){
  check(refined||points.length>=3,'请沿一个细胞的边界勾画一圈。')
  let poly=refined||(mode==='outline'?snap(sample(true,Math.max(1.5,.35/s))):points)
  let ys=poly.map(p=>p[1]),start=Math.max(2,2*Math.ceil(Math.min(...ys)/2)),end=Math.min(H-3,Math.max(...ys))
  const selected=[],counts=new Map()
  for(let y=start;y<=end;y+=2){
   let xs=[]
   for(let i=0;i<poly.length;i++){
    const [a,b]=poly[i],[c,d]=poly[(i+1)%poly.length]
    if((b>y)!==(d>y))xs.push(a+(y-b)*(c-a)/(d-b))
   }
   xs.sort((a,b)=>a-b)
   for(let t=0;t<xs.length;t+=2)for(let x=Math.max(2,2*Math.ceil(xs[t]/2));x<xs[t+1]&&x<W-2;x+=2){
    let j=x+W*y,id=labels[j]
    if(!id&&opts.mask&&!opts.mask[j])continue
    selected.push(j)
    if(id)counts.set(id,(counts.get(id)||0)+1)
   }
  }
  const pointSet=new Set(selected)
  check(area(selected)>=minArea,'勾画范围太小或在选区外，请沿一个细胞的边缘勾画。')
  check(disk(selected),'轮廓交叉或被选区边缘截断，请沿单个细胞画一圈。')
  let replace=[],keep=next
  // Preserve a substantial remnant when drawing one half of a fused cell.
  // Thin slivers from a boundary correction are reassigned by local propagation.
  for(let [id,cnt] of counts){
   let old=source.get(id),parts=components(old.filter(j=>!pointSet.has(j)))
   let large=parts.filter(p=>area(p)>=Math.max(minArea,area(old)*.22))
   check(large.length<=1,'轮廓把相邻细胞切成了几块，请缩小轮廓，或用切开工具。')
   if(cnt/old.length>.70||!large.length||!disk(large[0])){
    replace.push(id)
    if(keep===next||cnt>counts.get(keep))keep=id
   }
  }
  let spare=[]
  for(let [id] of counts){
   let parts=components(source.get(id).filter(j=>!pointSet.has(j)))
   if(!replace.includes(id))parts.shift()
   for(let p of parts)for(let j of p){spare.push(j);change(j,0)}
  }
  for(let j of selected)change(j,keep)
  // Nearest outward label wins. A genuine unlabelled region remains unlabelled.
  let waiting=new Set(spare)
  while(waiting.size){
   let fill=[]
   for(let j of waiting){
    let votes=new Map()
    for(let d of dirs)if(!waiting.has(j+d)&&out[j+d]!==keep){
     const id=out[j+d]
     votes.set(id,(votes.get(id)||0)+1)
    }
    if(votes.size)fill.push([j,[...votes].sort((a,b)=>b[1]-a[1])[0][0]])
   }
   if(!fill.length)break
   for(let [j,id] of fill){waiting.delete(j);change(j,id)}
  }
 }
 function divide(id,a,b){
  check(Math.min(area(a),area(b))>=minArea,'切开后有一侧太小，请让线穿过细胞内部。')
  check(disk(a)&&disk(b),'无法分出两个完整细胞，请沿分界线横穿细胞，或改画轮廓。')
  for(let j of a.length<b.length?a:b)change(j,next)
 }
 function splitByStroke(){
  let line=sample(false,1),id=pick(line[Math.floor(line.length/2)])
  let a=[],b=[]
  for(let j of source.get(id)){
   let [x,y]=xy(j),best=Infinity,side=0
   for(let i=1;i<line.length;i++){
    let [x0,y0]=line[i-1],dx=line[i][0]-x0,dy=line[i][1]-y0
    const q=dx*dx+dy*dy
    if(!q)continue
    let t=clamp(((x-x0)*dx+(y-y0)*dy)/q,0,1),d=(x-x0-t*dx)**2+(y-y0-t*dy)**2
    if(d<best){best=d;side=(y-y0)*dx-(x-x0)*dy}
   }
   ;(side>=0?a:b).push(j)
  }
  divide(id,a,b)
 }
 function join(id,other){
  check(id!==other,'请分别点选两个不同的细胞。')
  const list=source.get(other)
  check(list.some(j=>dirs.some(d=>labels[j+d]===id)),'只能合并共用边界的相邻细胞。')
  for(let j of list)change(j,id)
 }
 // Locate two dark cores of the selected cell at multiple thresholds, then grow
 // them simultaneously with geodesic costs that penalize crossing bright walls.
 // A shallow trough on the common wall of two fragments instead suggests fusion.
 function automatic(id){
  check(hasMembrane,'缺少细胞壁信号，请先生成曲面投影。')
  const all=source.get(id),rim=[],shared=new Map(),inner=[]
  const pct=(a,p)=>a.slice().sort((a,b)=>a-b)[Math.floor((a.length-1)*p)]
  const level=j=>signal[j]
  for(let j of all){
   let border=false
   for(let d of dirs){
    let k=j+d,o=labels[k]
    if(o===id)continue
    let v=level(j+d/2)
    border=true;rim.push(v)
    if(o){if(!shared.has(o))shared.set(o,[]);shared.get(o).push(v)}
   }
   if(!border)inner.push(level(j))
  }
  const floor=pct(inner.length?inner:all.map(level),.24)
  check(pct(rim,.83)-floor>12,'局部信号太弱，请手画轮廓或分界线。')
  const span=Math.max(25,pct(rim,.62)-floor)
  let mergeScore=Infinity,other=null
  for(let [k,wall] of shared){
   if(wall.length<Math.max(6,rim.length*.08))continue
   const depth=Math.max(floor,pct(source.get(k).map(level),.16))
   let z=(pct(wall,.5)-depth)/span
   if(z<mergeScore&&disk(all.concat(source.get(k)))){mergeScore=z;other=k}
  }
  const mass=area(all)
  let split=null,score=-Infinity
  function grow(a,b){
   const owner=new Map(),dist=new Map(),queue=[]
   function put(j,id,val){
    if(val>=(dist.get(j)??Infinity))return
    owner.set(j,id);dist.set(j,val)
    let lo=0,hi=queue.length
    while(lo<hi){let m=(lo+hi)>>1;if(queue[m][0]<val)hi=m;else lo=m+1}
    queue.splice(lo,0,[val,j])
   }
   for(let j of a)put(j,1,0)
   for(let j of b)put(j,2,0)
   while(queue.length){
    let [cost,j]=queue.pop()
    if(dist.get(j)!==cost)continue
    for(let d of dirs){
     let k=j+d
     if(labels[k]!==id||dist.get(k)<=cost)continue
     let v=(level(j)+level(k)+2*level(j+d/2))*.25
     let step=(Math.abs(d)>2*W?Math.SQRT2:1)*Math.exp(5*clamp((v-floor)/span,-.15,1.6))
     put(k,owner.get(j),cost+step)
    }
   }
   const g1=[],g2=[],wall=[]
   for(let j of all){
    if(owner.get(j)===1){
     g1.push(j)
     for(let d of dirs)if(owner.get(j+d)===2)wall.push(level(j+d/2))
    }else g2.push(j)
   }
   if(!wall.length||!disk(g1)||!disk(g2))return
   let small=Math.min(area(g1),area(g2)),contrast=(pct(wall,.5)-floor)/span
   if(small<Math.max(3.4,mass*.13))return
   let value=contrast+.25*small/mass
   if(value>score){split=[g1,g2];score=value}
  }
  if(mass>=9)for(let t of [.025,.055,.09,.13,.17,.21,.26,.3,.4,.53,.67]){
   let cores=components(all.filter(j=>level(j)<=floor+t*span))
   if(cores.length<2||cores[1].length<Math.max(3,all.length*.029))continue
   grow(cores[0],cores[1])
  }
  if(split&&score>(mass>29?.30:.40))return divide(id,...split)
  if(other&&mergeScore<.16&&mass+area(source.get(other))<48)return join(id,other)
  // With insufficient evidence for a topology change, adjust only the current
  // contour. Connect lattice edge midpoints in each intersected triangle.
  const links=new Map(),ring=[2,2*W+2,2*W,-2,-2*W-2,-2*W]
  for(let j of all)for(let i=0;i<6;i++){
   let a=ring[i],b=ring[(i+1)%6]
   if(labels[j+a]===id)continue
   let head=j+a/2,tail=labels[j+b]===id?j+(a+b)/2:j+b/2
   links.set(head,tail)
  }
  const first=links.keys().next().value,outline=[]
  let k=first
  do{
   check(links.has(k)&&outline.length<links.size,'轮廓不闭合，请重新勾画。')
   outline.push(xy(k))
   k=links.get(k)
  }while(k!==first)
  const poly=snap(sample(true,Math.max(1.5,.35/s),outline))
  draw(poly)
  check(affected.has(id),'没有检测到更可靠的边界，请手画轮廓或分界线。')
  const shifted=group(out,new Set([id])).get(id)
  check(shifted&&shifted.length>all.length*.7&&shifted.length<all.length*1.32,'边界偏移较大，请手画轮廓或分界线。')
 }
 if(mode==='delete'){for(let j of source.get(pick(points[0])))change(j,0)}
 else if(mode==='merge'){check(points.length>=2,'请再选择一个相邻细胞。');join(pick(points[0]),pick(points[points.length-1]))}
 else if(mode==='cut')splitByStroke()
 else if(mode==='outline'||mode==='add')draw()
 else if(mode==='auto')automatic(pick(points[0]))
 else throw Error('未知的细胞修正方式。')
 check(affected.size,'轮廓与原分割一致。')
 affected.delete(0)
 for(let [id,list] of group(out,affected)){
  check(disk(list),'本次修改会在细胞 #'+id+' 中留下孔洞或断片，请缩小范围后重画。')
 }
 return out
}
