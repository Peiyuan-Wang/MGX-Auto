// MGXM 2.0 stores directed neighbours, not an explicit face table.
// The viewer renders (v, n, nextTo(v,n)) and culls back faces by default.
// Pixel Y points down; physical Y points up. Walk E,N,NW,W,S,SE in pixel space.
function meshPatch(im,seg){
 const {W,H,s}=im,{labels}=seg
 const pad=Math.max(3,Math.round(1.5/s))
 const xmin=Math.max(0,seg.xmin+2-pad),ymin=Math.max(0,seg.ymin+2-pad)
 const xmax=Math.min(W-1,seg.xmax-2+pad),ymax=Math.min(H-1,seg.ymax-2+pad)
 const id=new Int32Array(W*H).fill(-1)
 const dirs=[1,-W,-W-1,-1,W,W+1]
 // Enclose accepted cells, with a small unlabelled margin. Use row
 // envelopes so a missing label does not cut a hole in the surface.
 const lo=new Int32Array(H).fill(W),hi=new Int32Array(H).fill(-1)
 for(let y=seg.ymin+2;y<=seg.ymax-2;y+=2){
  let a=W,b=-1
  for(let x=seg.xmin+2;x<=seg.xmax-2;x+=2)if(labels[x+y*W]>0){a=Math.min(a,x);b=x}
  if(b<0)continue
  for(let j=Math.max(y-pad,0);j<=Math.min(y+pad,H-1);j++){
   const dx=Math.max(2,Math.ceil(Math.sqrt(pad*pad-(j-y)**2)))
   lo[j]=Math.min(lo[j],a-dx);hi[j]=Math.max(hi[j],b+dx)
  }
 }
 // Avoid narrow spikes in the unlabeled rim.
 for(let y=ymin+1;y<=ymax;y++){lo[y]=Math.min(lo[y],lo[y-1]+2);hi[y]=Math.max(hi[y],hi[y-1]-2)}
 for(let y=ymax-1;y>=ymin;y--){lo[y]=Math.min(lo[y],lo[y+1]+2);hi[y]=Math.max(hi[y],hi[y+1]-2)}
 function ring(x,y,k){
  let bits=0
  if(x+1<W&&id[k+1]>=0)bits|=1
  if(y&&id[k-W]>=0)bits|=2
  if(y&&x&&id[k-W-1]>=0)bits|=4
  if(x&&id[k-1]>=0)bits|=8
  if(y+1<H&&id[k+W]>=0)bits|=16
  if(y+1<H&&x+1<W&&id[k+W+1]>=0)bits|=32
  return bits
 }
 const degree=Uint8Array.from({length:64},(_,i)=>i.toString(2).replaceAll('0','').length)
 function build(trim){
  id.fill(-1)
  for(let y=ymin;y<=ymax;y++){
   let start=trim?Math.max(xmin,lo[y]):xmin,end=trim?Math.min(xmax,hi[y]):xmax
   if(start>end)return null
   id.fill(0,y*W+start,y*W+end+1)
  }
  // Unlabelled L2 margins can contain true gaps. Cut them out rather
  // than connecting an unsupported height to the bottom of the stack.
  const inner=im.layer==='L2'
  if(inner)for(let y=ymin;y<=ymax;y++)for(let k=y*W+xmin;k<=y*W+xmax;k++)
   if(!im.quality[k])id[k]=-1
  // A two-neighbour corner can form a duplicate, reversed face in MGX.
  for(let pass=0;pass<(inner?32:4);pass++){
   let removed=0
   for(let y=ymin;y<=ymax;y++)for(let x=xmin;x<=xmax;x++){
    const k=y*W+x
    if(id[k]<0)continue
    const a=ring(x,y,k),d=degree[a]
    if(d<3||inner&&d<6&&degree[a&((a>>1)|((a&1)<<5))]!==d-1){id[k]=-1;removed++}
   }
   if(!removed)break
  }
  let n=0,edges=0,faces=0
  const rings=new Uint8Array(W*H)
  for(let y=ymin;y<=ymax;y++)for(let x=xmin;x<=xmax;x++){
   let k=y*W+x
   if(!(x%2||y%2)&&labels[k]>0){
    // Every coarse labelled point needs a full surrounding refined grid.
    for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++)if(!(id[k+j*W+i]>=0))return null
   }
   if(id[k]<0)continue
   const a=rings[k]=ring(x,y,k),d=degree[a],pairs=degree[a&((a>>1)|((a&1)<<5))]
   if(d<3||pairs!==(d===6?6:d-1))return null
   id[k]=n++;edges+=d;faces+=pairs
  }
  if(!inner&&n-edges/2+faces/3!==1)return null
  return {id,rings,n,edges,dirs,xmin,xmax,ymin,ymax}
 }
 const patch=build(true)||build(false)
 must(patch,'选区边缘无法形成连续网格，请检查图像边界。')
 return patch
}
// Attribute map names and typed defaults follow the sample's MGXM 2.0
// layout. All absolute offsets are calculated for the current graph.
function mgxmAttributes(start,low,high){
 const specs=[
  ['Vertex Signal Unit',4],['Cell Parent',4],['Triangle Value Color Map',4],
  ['ImageTex',4],['Vertex TexCoord2D',8],['Triangle Value Bounds',8],
  ['Cell Axis Color',12],['Triangle Index',4],['Wall Heat',4],['HasImageTex',1],
  ['Cell Heat',4],['Vertex Signal Bounds',8,[low,high]],['Triangle Value',4],
  ['Triangle Index Color Map',4],['Cell Color',8],['Cell Normal',12],
  ['Cell CenterVis',12],['Cell Center',12],['Triangle Color',12],
  ['Cell NormalVis',12],['Cell Heat Bounds',8,[0,1]],['Cell Axis',36],['Cell Axis Vis',36]]
 const a=new Uint8Array(2048),d=new DataView(a.buffer)
 const u=(i,v)=>d.setUint32(i,v,true),f=(i,v)=>d.setFloat32(i,v,true)
 // Empty junction vertex list, junction neighbourhoods and 3D cell list.
 u(16,specs.length)
 let p=24+(specs.length+1)*8
 const key=name=>{u(p,name.length);p+=4;for(let c of name)a[p++]=c.charCodeAt(0)}
 specs.forEach(([name,size,value],i)=>{
  u(24+i*8,start+p);key(name);u(p,value?1:0);p+=8
  if(value){key(name);f(p,value[0]);f(p+4,value[1]);p+=8}
  if(name==='Triangle Value Bounds')f(p+4,1)
  p+=size
 })
 u(24+specs.length*8,start+p)
 return a.subarray(0,p)
}
// Three different coarse labels produce a triangle whose three midpoints
// are all wall vertices. The old centre face had no owning cell. Replace
// this one patch by six triangles, joined at a real shared wall junction.
// A zero label counts as the exterior; no exterior label becomes a cell.
function meshJunctions(im,seg,patch){
 const {W}=im,{labels}=seg,{id,rings,dirs,xmin,xmax,ymin,ymax}=patch
 const stars=new Map(),junctions=[]
 function star(k){
  const i=id[k]
  if(stars.has(i))return stars.get(i)
  const a=[]
  for(let j=0;j<6;j++)if(rings[k]&(1<<j))a.push(id[k+dirs[j]])
  stars.set(i,a)
  return a
 }
 function split(a,b,c){
  if(labels[a]===labels[b]||labels[b]===labels[c]||labels[c]===labels[a])return
  const centre=patch.n+junctions.length
  must(centre<1999999,'分叉网格超出本版容量，请减小选区。')
  const ab=(a+b)/2,bc=(b+c)/2,ca=(c+a)/2
  const fan=[id[a],id[ab],id[b],id[bc],id[c],id[ca]]
  must(fan.every(v=>v>=0),'分叉位于网格外，请检查选区边缘。')
  stars.set(centre,fan)
  junctions.push([(a%W+b%W+c%W)/3,((a/W|0)+(b/W|0)+(c/W|0))/3])
  star(a).push(centre);star(b).push(centre);star(c).push(centre)
  const middle=[ab,bc,ca]
  for(let j=0;j<3;j++){
   const near=star(middle[j]),u=id[middle[(j+1)%3]],v=id[middle[(j+2)%3]]
   const next=near.filter(k=>k!==u&&k!==v)
   must(next.length===near.length-2,'分叉重建缺少相邻边。')
   next.push(centre)
   stars.set(id[middle[j]],next)
  }
 }
 for(let y=ymin+(ymin%2);y<=ymax-2;y+=2)for(let x=xmin+(xmin%2);x<=xmax-2;x+=2){
  const k=y*W+x,across=k+2*W+2
  if(labels[k]===labels[across])continue
  split(k,across,k+2)
  split(k,k+2*W,across)
 }
 return {junctions,stars,star}
}

function meshSample(field,x,y,W,H){
 x=Math.min(W-1,Math.max(0,x));y=Math.min(H-1,Math.max(0,y))
 const a=Math.min(W-2,Math.floor(x)),b=Math.min(H-2,Math.floor(y))
 const j=b*W+a,u=x-a,v=y-b
 return ((1-u)*field[j]+u*field[j+1])*(1-v)+((1-u)*field[j+W]+u*field[j+W+1])*v
}

// Relax wall nodes as a single graph: a point on a shared side moves
// exactly once per sweep, and every adjacent polygon sees the same point.
// Keep the original even-pixel label lattice untouched for future edits.
function relaxMeshWalls(im,patch,graph,px,py,lab,walls){
 const {W,H,signal}=im,{stars}=graph
 const arcs=[],byVertex=new Map()
 for(const i of walls){
  const fan=stars.get(i),chain=fan.filter(k=>lab[k]===-1)
  must(chain.length===(i>=patch.n?3:2),'细胞共边无法连续连接，请检查分割。')
  const row={i,fan,chain,x0:px[i],y0:py[i],x:px[i],y:py[i]}
  arcs.push(row);byVertex.set(i,row)
 }
 // Coordinates are in pixels (Y downward). This signed area is positive
 // for a CCW face in physical space. Check every incident face before a
 // move, including the shorter triangles around newly inserted centres.
 function safe(row,x,y){
  const fan=row.fan
  for(let j=0;j<fan.length;j++){
   const a=fan[j],b=fan[(j+1)%fan.length]
   if(!((py[a]-y)*(px[b]-x)-(px[a]-x)*(py[b]-y)>=.115))return false
  }
  return true
 }
 function move(row,x,y){
  const {i,x0,y0}=row
  // Bound even cumulative movement to less than one raw pixel.
  const limit=i<patch.n ? .88 : .58
  const scale=Math.min(1,limit/(Math.hypot(x-x0,y-y0)||1e-9))
  const dx=x0+(x-x0)*scale-px[i],dy=y0+(y-y0)*scale-py[i]
  for(let t=1;t>=.03125;t*=.5){
   const u=px[i]+t*dx,v=py[i]+t*dy
   if(safe(row,u,v)){px[i]=u;py[i]=v;break}
  }
 }
 const rounds=4
 for(let pass=0;pass<rounds;pass++){
  for(const row of arcs){
   const {i,chain}=row
   const a=chain[0],b=chain[1],c=chain[2]
   let x=px[i],y=py[i]
   if(c===undefined){
    x+=.68*((px[a]+px[b])/2-x)
    y+=.68*((py[a]+py[b])/2-y)
    if(signal&&pass<rounds-1){
     // A short normal profile gently attracts the new position to a
     // bright wall. Bound this term to avoid chasing remote bright spots.
     const dx=px[b]-px[a],dy=py[b]-py[a],d=Math.hypot(dx,dy)||1
     const nx=-dy/d,ny=dx/d
     const diff=meshSample(signal,x+nx,y+ny,W,H)-meshSample(signal,x-nx,y-ny,W,H)
     const shift=.16*Math.max(-1,Math.min(1,diff/95))
     x+=nx*shift;y+=ny*shift
    }
   }else{
    x+=.42*((px[a]+px[b]+px[c])/3-x)
    y+=.42*((py[a]+py[b]+py[c])/3-y)
   }
   row.x=x;row.y=y
  }
  for(const row of arcs)move(row,row.x,row.y)
 }
 // At three-way junctions a Laplacian alone can pull one pair of walls
 // into an acute angle. Open tight corners along the local gradient of
 // cos(angle), distributing the displacement over the three wall points.
 for(let pass=0;pass<4;pass++){
  for(const row of arcs){
   const {i,chain}=row
   for(let j=0;j<(chain.length===3?3:1);j++){
    const a=chain[j],b=chain[(j+1)%chain.length]
    const ax=px[a]-px[i],ay=py[a]-py[i],bx=px[b]-px[i],by=py[b]-py[i]
    const da=Math.hypot(ax,ay),db=Math.hypot(bx,by),cos=(ax*bx+ay*by)/(da*db)
    if(cos<=-.24)continue
    const ux=(bx/db-cos*ax/da)/da,uy=(by/db-cos*ay/da)/da
    const vx=(ax/da-cos*bx/db)/db,vy=(ay/da-cos*by/db)/db
    const t=.94*(cos+.24)/(ux*ux+uy*uy+vx*vx+vy*vy+(ux+vx)**2+(uy+vy)**2+1e-9)
    move(row,px[i]+t*(ux+vx),py[i]+t*(uy+vy))
    move(byVertex.get(a),px[a]-t*ux,py[a]-t*uy)
    move(byVertex.get(b),px[b]-t*vx,py[b]-t*vy)
   }
  }
 }
 let smoothed=0
 for(const row of arcs){
  must(safe(row,px[row.i],py[row.i]),'平滑后存在翻转面，已停止生成网格。')
  if(Math.hypot(px[row.i]-row.x0,py[row.i]-row.y0)>.001)smoothed++
 }
 return {smoothed,rounds}
}

function makeMesh(im,seg){
 const {labels}=seg,{ht,proj,W,H,s,dz,L}=im
 const patch=meshPatch(im,seg)
 const {id,rings,dirs,xmin,xmax,ymin,ymax}=patch
 must(patch.n>0&&patch.n<2000000,'网格超出有效范围，请减小选区。')
 const graph=meshJunctions(im,seg,patch),{junctions,stars,star}=graph
 const n=patch.n+junctions.length,edges=patch.edges+6*junctions.length
 const px=new Float64Array(n),py=new Float64Array(n),lab=new Int32Array(n)
 const grid=new Uint32Array(patch.n),walls=[]
 let low=Infinity,high=-Infinity
 for(let y=ymin;y<=ymax;y++)for(let x=xmin;x<=xmax;x++){
  const k=y*W+x,i=id[k]
  if(i<0)continue
  grid[i]=k;px[i]=x;py[i]=y
  const delta=(x%2)+(y%2)*W,a=labels[k-delta]||0,b=labels[k+delta]||0
  lab[i]=a===b?a:-1
  if(lab[i]===-1){walls.push(i);star(k)}
  else {low=Math.min(low,proj[k]);high=Math.max(high,proj[k])}
  must(Number.isFinite(ht[k]),'网格高度无效。')
 }
 junctions.forEach(([x,y],j)=>{
  const i=patch.n+j
  px[i]=x;py[i]=y;lab[i]=-1;walls.push(i)
 })
 // Sort before relaxation. Rotation order is preserved by the face tests.
 for(const [i,near] of stars){
  const angle=k=>Math.atan2(py[i]-py[k],px[k]-px[i])
  near.sort((a,b)=>angle(a)-angle(b))
 }
 const stats=relaxMeshWalls(im,patch,graph,px,py,lab,walls)
 seg.meshStats={...stats,junctions:junctions.length,wallVertices:walls.length}
 // Use the signal range of the final, resampled graph for the display
 // attribute. A bright pixel may no longer coincide with a wall vertex.
 for(const i of walls){
  const value=Math.fround(meshSample(proj,px[i],py[i],W,H))
  low=Math.min(low,value);high=Math.max(high,value)
 }
 must(high>low&&Number.isFinite(low+high),'网格没有可显示的投影信号，请检查层序和选区。')
 const tail=25+54*n+8*edges,footer=mgxmAttributes(tail,low,high)
 const buf=new ArrayBuffer(tail+footer.length),d=new DataView(buf),raw=new Uint8Array(buf)
 const U=(i,v)=>d.setUint32(i,v,true),F=(i,v)=>d.setFloat32(i,v,true),D=(i,v)=>d.setFloat64(i,v,true)
 raw.set(new TextEncoder().encode('MGXM 2.0 \x04\0\0\0MGXM'));U(17,n)
 let p=21+46*n;U(p,n);p+=4
 for(let i=0;i<n;i++){
  const o=21+46*i,x=px[i],y=py[i],k=grid[i]
  const h=lab[i]===-1?meshSample(ht,x,y,W,H):ht[k]
  const value=lab[i]===-1?meshSample(proj,x,y,W,H):proj[k]
  D(o,(x-(W-1)/2)*s);D(o+8,((H-1)/2-y)*s);D(o+16,((L-1)/2-h)*dz+(im.offset??.9))
  U(o+24,-1);F(o+28,value);U(o+32,lab[i]);U(o+40,i)
  raw[o+44]=106 // vertex type 'j', not selected
  U(p,i);let base=p;p+=8
  const near=stars.get(i)
  if(near){for(const j of near){U(p,j);p+=8}}
  else for(let j=0;j<6;j++)if(rings[k]&(1<<j)){U(p,id[k+dirs[j]]);p+=8}
  U(base+4,(p-base)/8-1)
 }
 must(p===tail)
 raw.set(footer,p)
 return buf
}
