function must(ok,msg='网格布局不兼容。请使用已完成分割的 MGXM 2.0 单层表面。'){if(!ok)throw Error(msg)}
function parseMesh(buffer,im){
 const view=new DataView(buffer),u=i=>view.getUint32(i,true),int=i=>view.getInt32(i,true),db=i=>view.getFloat64(i,true)
 must(buffer.byteLength>=25&&new TextDecoder().decode(buffer.slice(0,17))==='MGXM 2.0 \x04\x00\x00\x00MGXM')
 const n=u(17),end=21+46*n
 must(n>0&&n<2000000&&end+4<buffer.byteLength&&u(end)===n)
 const x=new Float64Array(n), y=new Float64Array(n),z=new Float64Array(n), lab=new Int32Array(n),ptr=new Uint32Array(n+1)
 const cells=new Map()
 let pos=end+4
 for(let i=0;i<n;i++){
  const o=21+46*i
  x[i]=db(o);y[i]=db(o+8);z[i]=db(o+16);lab[i]=int(o+32)
  must(u(o+40)===i&&Number.isFinite(x[i]+y[i]+z[i]))
  if(lab[i]>0&&!cells.has(lab[i])){cells.set(lab[i],{id:lab[i],A:0,x:0,y:0,z:0,adj:new Map()});must(cells.size<=4000,'本版最多处理 4000 个细胞。')}
  must(pos+8<=view.byteLength&&u(pos)===i)
  const count=u(pos+4);must(count>=2&&count<=256&&pos+8+count*8<=view.byteLength)
  ptr[i]=pos+8
  for(let j=pos+8;j<pos+8+count*8;j+=8)must(u(j)<n&&u(j+4)===0)
  pos+=8+count*8
 }
 ptr[n]=pos+8
 must(cells.size>=10,'检测到的细胞不足 10 个。请确认已分割并保存细胞标签。')
 function consecutive(b,a,c){
   const end=ptr[b+1]-8
   for(let k=ptr[b];k<end;k+=8)if(u(k)===a)
    return u(k===ptr[b]?end-8:k-8)===c||u(k+8===end?ptr[b]:k+8)===c
   return false
 }
 function add(map,u,v){if(!map.has(u))map.set(u,[]);map.get(u).push(v)}
 for(let i=0;i<n;i++){
  if(lab[i]<=0)continue
  const cell=cells.get(lab[i]),end=ptr[i+1]-8
  for(let k=ptr[i];k<end;k+=8){
   const b=u(k),c=u(k+8===end?ptr[i]:k+8)
   if((lab[b]>0&&b<i)||(lab[c]>0&&c<i)||!consecutive(b,i,c)||!consecutive(c,i,b))continue
   must((lab[b]<=0||lab[b]===lab[i])&&(lab[c]<=0||lab[c]===lab[i]),'网格上有冲突的细胞标签，请在 MGX 里检查分割。')
   const ux=x[b]-x[i],uy=y[b]-y[i],uz=z[b]-z[i],vx=x[c]-x[i],vy=y[c]-y[i],vz=z[c]-z[i]
   const a=Math.hypot(uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx)*.5
   cell.A+=a;cell.x+=a*(x[i]+x[b]+x[c])/3;cell.y+=a*(y[i]+y[b]+y[c])/3;cell.z+=a*(z[i]+z[b]+z[c])/3
   if(lab[b]<=0&&lab[c]<=0){add(cell.adj,b,c);add(cell.adj,c,b)}
  }
 }
 const list=[...cells.values()].sort((a,b)=>a.id-b.id)
 let mean=[0,0,0]
 for(let cell of list){
  must(cell.A>0&&isFinite(cell.A))
  cell.center=[cell.x/cell.A,cell.y/cell.A,cell.z/cell.A]
  cell.center.forEach((q,i)=>mean[i]+=q/list.length)
 }
 const cov=Array(9).fill(0)
 for(let {center} of list)for(let i=0;i<9;i++)cov[i]+=(center[i%3]-mean[i%3])*(center[i/3|0]-mean[i/3|0])
 const m=cv.matFromArray(3,3,cv.CV_64F,cov),e=new cv.Mat(),v=new cv.Mat()
 cv.eigen(m,e,v)
 let [nx,ny,nz]=v.data64F.slice(6,9)
 m.delete();e.delete();v.delete()
 if(nz<0){nx=-nx;ny=-ny;nz=-nz}
 const l=Math.hypot(ny,nz)
 must(nz>0.05,'网格视角接近侧面，无法可靠投影。')
 return list.map(({id,A,adj,center})=>{
  const path=[],xy=[],first=adj.keys().next().value
  let i=first,prev=-1
  do{
   const a=adj.get(i)
   must(a&&a.length===2&&path.length<adj.size,'细胞 #'+id+' 的轮廓不闭合。请检查外缘和分割。')
   const X=x[i]-mean[0],Y=y[i]-mean[1],Z=z[i]-mean[2]
   xy.push([(im.W-1)/2+x[i]/im.s,(im.H-1)/2-y[i]/im.s]);path.push([l*X-nx*(ny*Y+nz*Z)/l,(nz*Y-ny*Z)/l])
   const next=a[0]===prev?a[1]:a[0];prev=i;i=next
  }while(i!==first)
  must(path.length>=3&&path.length===adj.size,'细胞 #'+id+' 存在分离或缺失的轮廓。')
  return {id,area:A,path,xy,center}
 })
}
function free(...objs){for(let obj of objs)obj.delete()}
function raster(paths,side,scale,sigma){
 const out=cv.Mat.zeros(side,side,sigma?cv.CV_8U:cv.CV_32S),vec=new cv.MatVector()
 for(let i=0;i<paths.length;i++){
  const path=paths[i],f=sigma?16:1, pts=new cv.Mat(path.length,1,cv.CV_32SC2),arr=pts.data32S
  for(let k=0;k<path.length;k++){arr[2*k]=Math.round((path[k][0]*scale+side/2)*f);arr[2*k+1]=Math.round((path[k][1]*scale+side/2)*f)}
  if(sigma)vec.push_back(pts)
  else{let single=new cv.MatVector();single.push_back(pts);cv.fillPoly(out,single,new cv.Scalar(i+1),8,0,new cv.Point(0,0));single.delete()}
  pts.delete()
 }
 if(sigma){
  cv.polylines(out,vec,true,new cv.Scalar(255),1,cv.LINE_AA,4)
  cv.GaussianBlur(out,out,new cv.Size(0,0),sigma)
 }
 vec.delete();return out
}
function coarse(p,b,report){
 function feature(paths){
  const base=raster(paths,256,1.75,.8),f=new cv.Mat(),blur=new cv.Mat()
  base.convertTo(f,cv.CV_32F);cv.GaussianBlur(f,blur,new cv.Size(0,0),3)
  cv.subtract(f,blur,f);free(base,blur);return f
 }
 const a=feature(p),y=feature(b),x=new cv.Mat(),src=new cv.Mat(),corr=new cv.Mat()
 cv.copyMakeBorder(a,x,56,56,56,56,cv.BORDER_CONSTANT)
 let best={score:-1},step=0
 function test(t,s){
   const aff=cv.getRotationMatrix2D(new cv.Point(128,128),-t,s)
   cv.warpAffine(y,src,aff,new cv.Size(256,256))
   cv.matchTemplate(x,src,corr,cv.TM_CCOEFF_NORMED)
   const hit=cv.minMaxLoc(corr)
   if(hit.maxVal>best.score)best={score:hit.maxVal,t,s,dx:(hit.maxLoc.x-56)/1.75,dy:(hit.maxLoc.y-56)/1.75}
   aff.delete();if(++step%32===0)report('对齐两个时间点',25+Math.floor(step/908*50))
 }
 for(let j=0;j<9;j++)for(let i=-180;i<180;i+=4)test(i,.65+.05*j)
 for(let [dt,ds] of [[1,.015],[.25,.005]]){
   const {t,s}=best
   for(let i=-3;i<=3;i++)for(let j=-3;j<=3;j++)test(t+dt*i,s+ds*j)
 }
 free(a,y,x,src,corr)
 const {t,s,dx,dy}=best,ct=Math.cos(t*Math.PI/180)*s,st=Math.sin(t*Math.PI/180)*s
 return {meta:best,paths:b.map(path=>path.map(([x,y])=>[x*ct-y*st+dx,x*st+y*ct+dy]))}
}
function deform(p,b,report){
 let target=raster(p,768,6,1.7),flow=new cv.Mat(),step=0
 for(let w of [101,73,49]){
  report('校正局部形变',76+(step++)*6)
  const source=raster(b,768,6,1.7)
  cv.calcOpticalFlowFarneback(source,target,flow,.65,4,w,6,7,1.5,0)
  cv.GaussianBlur(flow,flow,new cv.Size(0,0),w/5)
  const F=flow.data32F
  b=b.map(path=>path.map(([x,y])=>{
    const u=Math.round((x*6+384)*32)/32,v=Math.round((y*6+384)*32)/32
    const a=Math.floor(u),d=Math.floor(v),rx=u-a,ry=v-d
    if(a<0||a>=767||d<0||d>=767)return [x,y]
    const val=k=>((1-rx)*F[k]+rx*F[k+2])*(1-ry)+((1-rx)*F[k+1536]+rx*F[k+1538])*ry
    let k=2*(768*d+a)
    return [x+val(k)/6,y+val(k+1)/6]
  }))
  source.delete()
 }
 free(target,flow);return b
}
function track(early,late,report,inspectPairs){
 let extent=1
 for(let r of early.concat(late))for(let [x,y] of r.path)extent=Math.max(extent,Math.abs(x),Math.abs(y))
 let norm=Math.max(1,extent/57)
 for(let r of early.concat(late))r.path=r.path.map(([x,y])=>[x/norm,y/norm])
 const p=early.map(r=>r.path),q=late.map(r=>r.path)
 const {meta,paths}=coarse(p,q,report),b=deform(p,paths,report)
 for(let path of b)for(let [x,y] of path)must(Math.max(Math.abs(x),Math.abs(y))<63,'配准结果超出视野，请检查两期网格。')
 report('核对细胞重叠与面积',96)
 const a=raster(p,1536,12,0),l=raster(b,1536,12,0),X=a.data32S,Y=l.data32S
 const width=p.length+1,tab=new Uint32Array(width*(b.length+1)),n=new Uint32Array(b.length+1),m=new Uint32Array(width)
 for(let i=0;i<X.length;i++){tab[Y[i]*width+X[i]]++;n[Y[i]]++;m[X[i]]++}
 free(a,l)
 must(n.slice(1).every(x=>x)&&m.slice(1).every(x=>x),'细胞投影有遮挡，请检查两期网格。')
 late.forEach((r,i)=>{
  let line=tab.subarray(width*(i+1)+1,width*(i+2)),idx=line.indexOf(Math.max(...line))
  r.path=b[i];r.rigid=paths[i];r.best=line[idx]?early[idx].id:null;r.index=idx;r.overlap=line[idx]/n[i+1];r.reasons=[]
  let runner=-1
  for(let j=0;j<line.length;j++)if(j!==idx&&line[j]>(runner<0?0:line[runner]))runner=j
  r.second=runner<0?null:early[runner].id
  r.secondOverlap=runner<0?0:line[runner]/n[i+1]
  r.bestCover=line[idx]/m[idx+1]
 })
 let v=late.map(r=>r.overlap).sort((x,y)=>x-y)
 meta.poor=meta.score<.20||(v[(v.length-1)>>1]+v[v.length>>1])/2<.6
 const reverse=meta.poor?[]:reversePairs(early,late,tab,m,n,width)
 const conflicts=inspectPairs?.({late,meta,reverse})||[]
 const blocked=new Set(conflicts.map(p=>p.late))
 const assigned=new Map()
 late.forEach((r,i)=>{
  r.parent=!blocked.has(r.id)&&!meta.poor&&r.overlap>=.60?r.best:null
  if(meta.poor)r.reasons.push('整体配准弱')
  if(r.overlap<.80)r.reasons.push('重叠偏低')
  if(!r.parent)return
  let g=assigned.get(r.parent)||{count:0,area:0,cover:0}
  g.count++;g.area+=r.area;g.cover+=tab[width*(i+1)+r.index+1]/m[r.index+1];assigned.set(r.parent,g)
 })
 for(let r of late)if(r.parent){
  const g=assigned.get(r.parent),growth=g.area/early[r.index].area
  r.cover=g.cover;r.growth=growth
  if(g.cover<.72)r.reasons.push('母细胞覆盖不足')
  if(g.count>2)r.reasons.push('多于两个后代')
  if(growth<.8||growth>2.5)r.reasons.push('面积变化偏大')
 }
 return {early,late,meta,reverse,conflicts,metrics:{},notes:[],counts:{},ref:{}}
}
