function legacyPropose(im,opt={}){
 const {W,H,L,s,dz,ht,signal,quality}=im
 let cx=Math.floor(W/2),cy=Math.floor(H/2)
 const dist=(x,y)=>Math.hypot(x-cx,y-cy)*s
 const radii=[]
 for(let i=0;i<180;i++){
  let a=i*Math.PI/90,peak=0,end=0
  for(let r=5;r<=(opt.radius||56);r++){
   let x=Math.round(cx+Math.cos(a)*r/s),y=Math.round(cy+Math.sin(a)*r/s)
   if(x<4||y<4||x>W-5||y>H-5)break
   let j=x+y*W,z=ht[j]*dz
   if(!opt.radius&&r>24&&(peak-z>1||z>.73*L*dz||quality[j]>1.95))break
   peak=Math.max(peak,z);end=r
  }
  radii.push(end)
 }
 const rad=radii.map((r,i)=>quant(Array.from({length:11},(_,k)=>radii[(i+k+175)%180]),.5))
 const middle=quant(rad,.5)
 let tx=0,ty=0
 for(let i=0;i<180;i++){
  let a=i*Math.PI/90,c=Math.cos(a),b=Math.sin(a),r=Math.min(31,middle*.72)/s
  let z=ht[Math.round(cx+c*r)+W*Math.round(cy+b*r)]*dz
  tx-=c*z/90;ty-=b*z/90
 }
 const scale=Math.min(1,9/(Math.hypot(tx,ty)||1));tx*=scale;ty*=scale
 const radius=(x,y)=>opt.radius||Math.min(middle*.92+Math.max(0,Math.hypot(tx,ty)-4)*1.65+.55*((x-cx)*tx+(y-cy)*ty)/Math.max(1,Math.hypot(x-cx,y-cy)),rad[(180+Math.round(Math.atan2(y-cy,x-cx)*90/Math.PI))%180]-2.5)
 // Smooth the angular profile and suppress extensions toward neighbouring primordia.
 const raw=rad.map((_,i)=>{
  const t=i*Math.PI/90
  return radius(cx+100*Math.cos(t),cy+100*Math.sin(t))
 })
 const points=[]
 for(let i=0;i<180;i+=6){
  const t=i*Math.PI/90
  let r=0
  for(let j=-8;j<=8;j++)r+=raw[(i+j+180)%180]*(9-Math.abs(j))/81
  r=opt.radius||Math.max(6,Math.min(r,middle*.908+Math.max(0,Math.hypot(tx,ty)-4)*1.7))
  points.push([clamp(cx+r*Math.cos(t)/s,3,W-4),clamp(cy+r*Math.sin(t)/s,3,H-4)])
 }
 return points
}
// Only run on raw watershed output. A user-deleted cell is never reconstructed
// by packLabels, manual corrections, preview or export.
function refineWatershed(im,labels,cells,maskROI,box){
 const {W,H,quality,signal}=im
 const ring=[2,2*W+2,2*W,-2,-2*W-2,-2*W]
 const {disk}=editLattice(im),seen=new Uint8Array(W*H)
 const inside=(xs,ys,n)=>maskROI[Math.round(ys/n)*W+Math.round(xs/n)]
 let filled=0,refined=0
 // Only heal very small, enclosed cracks with valid surface data. Never
 // bridge a dark field, a larger missing cell or the boundary of a selection.
 for(let y=box.y0;y<=box.y1;y+=2)for(let x=box.x0;x<=box.x1;x+=2){
  const j=y*W+x
  if(labels[j]||seen[j])continue
  const gap=blankPatch(im,labels,j,seen,box,Infinity)
  if(!gap||gap.length>16||gap.some(k=>!maskROI[k]||!quality[k]))continue
  if(patchInfo(im,gap).area>1.8)continue
  const insideGap=new Set(gap)
  if(gap.some(k=>ring.some(d=>!labels[k+d]&&!insideGap.has(k+d))))continue
  const contacts=new Map()
  let low=255
  for(const k of gap){
   low=Math.min(low,signal[k])
   for(const d of ring){
    const id=labels[k+d]
    if(!id)continue
    const a=contacts.get(id)||{n:0,sum:0}
    a.n++;a.sum+=signal[k+d/2];contacts.set(id,a)
   }
  }
  if(contacts.size<2)continue
  // Leave a small but distinctly enclosed dark basin for manual review.
  if(gap.length>2&&[...contacts.values()].every(a=>a.sum/a.n>low+25))continue
  let best=0,score=-Infinity
  for(const [id,a] of contacts){
   const q=a.n*5-a.sum/a.n
   if(q<=score)continue
   const combined=cells[id-1].list.concat(gap)
   if(!disk(combined))continue
   const {xs,ys}=patchInfo(im,combined)
   if(!inside(xs,ys,1))continue
   score=q;best=id
  }
  if(best){
   for(const k of gap)labels[k]=best
   cells[best-1].list.push(...gap)
   filled+=gap.length
  }
 }
 // Updating only vertices whose old and new labels each occupy a single
 // arc of the 6-ring preserves both disks. Keep the outside boundary fixed.
 const sums=cells.map(({list})=>{
  let x=0,y=0
  for(const j of list){x+=j%W;y+=j/W|0}
  return {x,y,n:list.length,limit:Math.max(1,Math.floor(list.length*.12)),delta:0}
 })
 const around=new Int32Array(6),wall=new Float64Array(6)
 function move(j){
  const from=labels[j]
  if(!from)return
  let n=0
  for(let i=0;i<6;i++){
   const id=around[i]=labels[j+ring[i]]
   if(!id)return
   if(id===from)n++
  }
  if(n===0||n>=4||!maskROI[j])return
  let arcs=0
  for(let i=0;i<6;i++){
   if(around[i]!==around[(i+5)%6])arcs++
   const d=ring[i],m=signal[j+d/2]
   wall[i]=m+.35*(m-.5*(signal[j]+signal[j+d]))
  }
  if(arcs>3||arcs<2)return
  const x=j%W,y=j/W|0,a=sums[from-1]
  if(a.n<=4||a.delta<=-a.limit||!inside(a.x-x,a.y-y,a.n-1))return
  let best=0,gain=3
  for(let i=0;i<6;i++){
   const id=around[i]
   if(id===from||id===around[(i+5)%6])continue
   let m=0,before=0,after=0
   for(let k=0;k<6;k++){
    if(around[k]===id)m++
    if(around[k]!==from)before+=wall[k]
    if(around[k]!==id)after+=wall[k]
   }
   // Prefer a brighter ridge, with a small penalty per extra boundary edge.
   if(m<2||m<n)continue
   const improvement=after/(6-m)-before/(6-n)+6*(m-n)
   const b=sums[id-1]
   if(improvement>gain&&b.delta<b.limit&&inside(b.x+x,b.y+y,b.n+1)){
    gain=improvement;best=id
   }
  }
  if(!best)return
  const b=sums[best-1]
  labels[j]=best;refined++
  a.n--;a.delta--;a.x-=x;a.y-=y
  b.n++;b.delta++;b.x+=x;b.y+=y
 }
 // Opposite traversal on the second pass limits scan direction bias.
 for(let y=box.y0;y<=box.y1;y+=2)for(let x=box.x0;x<=box.x1;x+=2)move(y*W+x)
 for(let y=box.y1;y>=box.y0;y-=2)for(let x=box.x1;x>=box.x0;x-=2)move(y*W+x)
 return {rounds:2,refined,filled}
}

function segment(im,opt={}){
 const {W,H,s,signal,quality}=im
 const poly=opt.poly||propose(im,opt)
 must(validPoly(poly),'选区轮廓过小或有交叉。请调整边界点或重新圈选。')
 const maskROI=scanPoly(im,poly),{x0,x1,y0,y1}=boundsOf(poly)
 const pad=Math.ceil(8/s)
 const N=W*H,idx=new Int32Array(N),roots=new Int32Array(N),buckets=Array.from({length:256},()=>[])
 for(let y=Math.max(2,Math.floor(y0)-pad);y<=Math.min(H-3,y1+pad);y++)
 for(let x=Math.max(2,Math.floor(x0)-pad);x<=Math.min(W-3,x1+pad);x++){
  let i=x+y*W
  if(quality[i])buckets[signal[i]].push(i)
 }
 const dirs=[1,-1,W,-W],cut=opt.cut||19,weak=new Uint8Array(N)
 // A root stores its negative flooded size. A broad basin behind a slightly
 // weaker saddle is worth keeping; isolated small minima use the full cut.
 function find(i){
  while(roots[i]>0){
   if(roots[roots[i]]>0)roots[i]=roots[roots[i]]
   i=roots[i]
  }
  return i
 }
 function shallow(id,l){
  const depth=l-signal[id]
  if(depth>=cut)return false
  if(depth>=cut*.73&&-roots[id]*s*s>=1.8){weak[id]=1;return false}
  return true
 }
 for(let l=0;l<256;l++)for(let i of buckets[l]){
  let best=0,dark=256
  for(let d of dirs)if(idx[i+d]&&signal[i+d]<dark){best=find(idx[i+d]);dark=signal[i+d]}
  if(!best){roots[i]=-1;idx[i]=i;continue}
  for(let d of dirs)if(idx[i+d]){
   let other=find(idx[i+d])
   if(other===best)continue
   if(signal[other]<signal[best]&&shallow(best,l)){
    roots[other]+=roots[best];roots[best]=other;best=other
   }else if(shallow(other,l)){
    roots[best]+=roots[other];roots[other]=best
   }
  }
  roots[best]--;idx[i]=best
 }
 const dropped=[],groups=new Map(),D=2,nb=[D,-D,W*D,-W*D,(W+1)*D,-(W+1)*D]
 function pending(list,info,reason){
  if(list.length<3)return
  const xy=skippedOutline(list,W)
  if(xy)dropped.push({xy,...info,seed:list[0],reason})
 }
 const mask=new Int32Array(N)
 for(let y=2;y<H-2;y+=D)for(let x=2;x<W-2;x+=D){
  const pos=x+y*W
  if(!idx[pos]||mask[pos])continue
  const root=find(idx[pos])
  let touch=false,wall=0,n=0,ridges=0
  const list=[pos]
  mask[pos]=root
  for(let i=0;i<list.length;i++){
   const j=list[i]
   for(const d of nb){
    const u=j+d
    if(!idx[u])touch=true
    else if(find(idx[u])===root){if(!mask[u]){list.push(u);mask[u]=root}}
    else {
     // A one-pixel membrane may fall on either endpoint of the edge.
     const peak=Math.max(signal[j],signal[j+d/2],signal[u])
     wall+=peak;n++
     if(peak-Math.max(signal[j-d],signal[u+d])>=cut*.5)ridges++
    }
   }
  }
  if(touch||!n)continue
  const {xs,ys,area}=patchInfo(im,list)
  if(!maskROI[Math.round(ys)*W+Math.round(xs)])continue
  const slope=area/(list.length*4*s*s),contrast=wall/n-signal[root],flags=[]
  if(area<7)flags.push('偏小')
  if(area>85)flags.push('偏大')
  if(slope>1.9)flags.push('坡度大')
  if(weak[root]||contrast<cut)flags.push('弱壁')
  // The component is connected. Euler characteristic 1 excludes holes.
  let chi=0,faces=0
  for(const j of list){
   const a=+(mask[j+D]===root),b=+(mask[j+W*D]===root),c=+(mask[j+(W+1)*D]===root)
   chi+=1-a-b-c+a*c+b*c;faces+=a*c+b*c
  }
  if(chi!==1)continue
  // The centre is only a prefilter. checkedMesh tests every edge after smoothing.
  // Size alone cannot reject a cell. For unusual sizes or steep slopes
  // also require a bright ridge with darker pixels on both sides.
  const unusual=area<7||area>85||slope>2.6
  const core=area>=3||list.some(j=>nb.every(d=>mask[j+d]===root))
  const evidence=contrast>=cut*1.5&&ridges/n>=(area<3 ? .65 : .35)
  if(!core||!faces||contrast<cut*.6||(unusual&&!evidence)){
   if(!flags.includes('弱壁')&&!evidence)flags.push('壁信号不足')
   pending(list,{xs,ys,area},flags.join('、')||'缺少边界证据')
   continue
  }
  if(!groups.has(root)||groups.get(root).list.length<list.length)
   groups.set(root,{xs,ys,list,area,flags,contrast,peak:wall/n})
 }
 // Noise can create hundreds of short ridges around chance minima. If
 // small fragments dominate, require a distinct lumen rather than a single
 // dark pixel. Uniform fields of genuinely small cells can still pass.
 let small=0
 for(const c of groups.values())if(c.area<7)small++
 if(small*3>groups.size*2)for(const [root,c] of groups){
  const {xs,ys,area,list,contrast,peak}=c
  if(area>=7)continue
  const mean=list.reduce((v,j)=>v+signal[j],0)/list.length
  if(peak-mean>=Math.max(cut*1.5,contrast*.6))continue
  pending(list,{xs,ys,area},'偏小、胞腔信号不清晰')
  groups.delete(root)
 }
 const labels=new Int32Array(N),cells=[...groups.values()].sort((a,b)=>a.ys-b.ys)
 let xmin=W,xmax=0,ymin=H,ymax=0
 cells.forEach(({list},i)=>{for(let j of list){labels[j]=i+1;let x=j%W,y=Math.floor(j/W);xmin=Math.min(xmin,x);xmax=Math.max(xmax,x);ymin=Math.min(ymin,y);ymax=Math.max(ymax,y)}})
 must(cells.length>=10,'找到的闭合细胞太少。请检查通道、Z 轴方向和空间标定。')
 const stats=refineWatershed(im,labels,cells,maskROI,{x0:xmin,x1:xmax,y0:ymin,y1:ymax})
 // A recovered crack is no longer an unlabelled candidate.
 for(let i=dropped.length-1;i>=0;i--){
  if(labels[dropped[i].seed])dropped.splice(i,1)
  else delete dropped[i].seed
 }
 const seg=packLabels(im,labels)
 for(const c of seg.cells)c.flags=cells[c.sourceId-1].flags
 stats.tinyReviewed=reviewSmallCells(im,seg,cells)
 const retained=seg.cells.filter(c=>c.flags.length).length
 return {...seg,dropped,segStats:{...stats,retained,pending:dropped.length},rad:Math.sqrt(polyArea(poly)/Math.PI)*s}
}

function skippedOutline(list,W){
 const ring=[2,2*W+2,2*W,-2,-2*W-2,-2*W],set=new Set(list),next=new Map()
 for(let j of list)for(let i=0;i<6;i++){
  let a=ring[i],b=ring[(i+1)%6]
  if(!set.has(j+a))next.set(j+a/2,set.has(j+b)?j+(a+b)/2:j+b/2)
 }
 const first=next.keys().next().value,xy=[]
 let j=first
 do{
  if(!next.has(j)||xy.length>=next.size)return null
  xy.push([j%W,Math.floor(j/W)])
  j=next.get(j)
 }while(j!==first)
 return xy.length===next.size?xy:null
}

// Recheck the lumen on the final lattice. This is an annotation pass only.
// Keep the size reference from before refinement, then use the packed area.
function reviewSmallCells(im,{labels,cells},initial){
 const ranked=initial.map(c=>c.area).sort((a,b)=>a-b)
 const tiny=Math.min(13,Math.max(7,ranked[ranked.length>>1]*.33))
 const {dirs}=editLattice(im),{signal}=im
 let count=0
 for(const [i,c] of cells.entries()){
  if(c.area>=tiny)continue
  count++
  const inner=[],rim=[]
  for(const j of c.list){
   let inside=true
   for(const d of dirs)if(labels[j+d]!==i+1){
    inside=false
    rim.push(Math.max(signal[j],signal[j+d/2],signal[j+d]))
   }
   if(inside)inner.push(signal[j])
  }
  if(!inner.length||quant(rim,.5)-quant(inner,.5)<18)c.flags.push('小格胞腔不清')
  if(!c.flags.includes('偏小'))c.flags.push('偏小')
 }
 return count
}
