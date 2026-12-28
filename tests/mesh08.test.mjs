import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
const read=f=>readFileSync(new URL(f,import.meta.url),'utf8')
const cv=createRequire(import.meta.url)('../vendor/opencv.js')
await new Promise(r=>cv.then(()=>r()))
const {makeMesh,parseMesh,packLabels,meshPatch,skippedOutline}=Function('cv',
 ['../engine.js','../correct.js','../seg.js','../mesh.js'].map(read).join('\n')+
 '\nreturn {makeMesh,packLabels,parseMesh,meshPatch,skippedOutline}')(cv)
function fixture(){
 const W=108,H=108,s=.2,N=W*H,ht=new Float32Array(N),proj=new Float32Array(N),signal=new Uint8Array(N),labels=new Int32Array(N)
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const j=y*W+x
  ht[j]=6+.02*x+.01*y
  proj[j]=3+.0625*x+.125*y
  const dx=Math.min(...[30,54,78].map(t=>Math.abs(x-t)))
  const dy=Math.min(...[30,54,78].map(t=>Math.abs(y-t)))
  signal[j]=Math.round(200*Math.exp(-(Math.min(dx,dy)**2)/4))
  if(x%2||y%2||x<6||y<6||x>98||y>100)continue
  const wavy=(y%12<6)?2:0
  labels[j]=1+Math.floor((x-6+wavy)/24)+4*Math.floor((y-6)/24)
 }
 return {im:{W,H,s,ht,proj,signal,dz:.5,L:42},labels}
}
// Count all existing oriented triangular faces from the binary graph, independent
// of the area parser. A face with three wall labels was an unowned corner.
function topology(buf,im,linear=false){
 const d=new DataView(buf),u=p=>d.getUint32(p,true),f=p=>d.getFloat64(p,true)
 const n=u(17),ptr=new Uint32Array(n),lab=new Int32Array(n),x=new Float64Array(n),y=new Float64Array(n)
 let p=25+46*n,edges=0,faces=0,empty=0
 assert.equal(u(p-4),n)
 for(let i=0;i<n;i++){
  const pos=21+46*i
  lab[i]=d.getInt32(pos+32,true);x[i]=f(pos);y[i]=f(pos+8)
  if(linear){
   const xx=x[i]/im.s+(im.W-1)/2,yy=(im.H-1)/2-y[i]/im.s
   assert(Math.abs(d.getFloat32(pos+28,true)-(3+.0625*xx+.125*yy))<2e-6)
   assert(Math.abs(f(pos+16)-(.9+im.dz*((im.L-1)/2-(6+.02*xx+.01*yy))))<2e-6)
  }
  assert.equal(u(p),i)
  const count=u(p+4)
  assert(count>=3&&count<=12)
  ptr[i]=p;edges+=count;p+=8+count*8
 }
 function neighbor(i,k){return u(ptr[i]+8+(k%u(ptr[i]+4))*8)}
 function follows(b,c,a){
  for(let k=0;k<u(ptr[b]+4);k++)if(neighbor(b,k)===c)return neighbor(b,k+1)===a
  return false
 }
 for(let a=0;a<n;a++){
  for(let k=0;k<u(ptr[a]+4);k++){
   const b=neighbor(a,k),c=neighbor(a,k+1)
   if(a>b||a>c||!follows(b,c,a)||!follows(c,a,b))continue
   const area=(x[b]-x[a])*(y[c]-y[a])-(y[b]-y[a])*(x[c]-x[a])
   assert(area>0)
   if(lab[a]===-1&&lab[b]===-1&&lab[c]===-1)empty++
   faces++
  }
 }
 assert.equal(n-edges/2+faces,1)
 return {n,edges:edges/2,faces,empty}
}
function smoothness(rows){
 let sum=0,count=0,sharp=0,bends=0,max=0,rms=0
 for(const {xy} of rows){
  for(let i=0;i<xy.length;i++){
   const [x,y]=xy[i],[a,b]=xy[(i+1)%xy.length],[c,d]=xy[(i+xy.length-1)%xy.length]
   const cos=((a-x)*(x-c)+(b-y)*(y-d))/(Math.hypot(a-x,b-y)*Math.hypot(x-c,y-d))
   const angle=Math.acos(Math.min(1,Math.max(-1,cos)))*180/Math.PI
   sum+=angle;count++;rms+=angle*angle
   max=Math.max(max,angle)
   if(angle>80)bends++
   if(angle>90.0001)sharp++
  }
 }
 return {mean:+(sum/count).toFixed(2),rms:+Math.sqrt(rms/count).toFixed(2),max:+max.toFixed(2),sharp,bends}
}
test('shared corners own all wall faces, positions and fields agree with bilinear samples',()=>{
 const {im,labels}=fixture(),seg=packLabels(im,labels)
 const patch=meshPatch(im,seg),next=makeMesh(im,seg),after=topology(next,im,true)
 // Each 3-way junction adds one vertex and two faces to the planar graph.
 const original=seg.cells.map(c=>({xy:skippedOutline(c.list,im.W)}))
 const updated=parseMesh(next,im)
 const junctions=seg.meshStats.junctions
 assert(junctions>0)
 assert.equal(after.empty,0)
 assert.equal(after.n,patch.n+junctions)
 assert.equal(after.faces,1-patch.n+patch.edges/2+2*junctions)
 assert.equal(updated.length,16)
 assert.deepEqual(updated.map(r=>r.id),seg.cells.map(c=>c.sourceId))
 assert.deepEqual(seg.labels,labels)
 assert.deepEqual(makeMesh(im,packLabels(im,labels)),next)
 assert(seg.meshStats.smoothed>0&&seg.meshStats.rounds>=2)
 assert(smoothness(updated).mean<smoothness(original).mean)
 assert.equal(smoothness(updated).sharp,0)
})
test('adjacent branch points and several tiny labels do not invert triangles',()=>{
 const {im,labels}=fixture()
 for(let y=44;y<60;y+=2)for(let x=48;x<58;x+=2)labels[x+y*im.W]=17+((y-44)/2)*5+(x-48)/2
 const seg=packLabels(im,labels),next=makeMesh(im,seg)
 assert.equal(topology(next,im).empty,0)
 assert.equal(parseMesh(next,im).length,56)
})
test('normal-profile attraction moves walls closer to the known bright lines',()=>{
 const {im,labels}=fixture()
 const error=signal=>{
  const buf=makeMesh({...im,signal},packLabels(im,labels))
  const rows=parseMesh(buf,im)
  let sum=0,n=0
  for(const {xy} of rows)for(const [x,y] of xy){
   if(x<15||y<15||x>90||y>90)continue
   sum+=Math.min(...[30,54,78].map(t=>Math.min(Math.abs(x-t),Math.abs(y-t))))
   n++
  }
  return sum/n
 }
 assert(error(im.signal)<error(null))
})

test('edited walls preserve the geometry of a distant, unrelated cell',()=>{
 const {im,labels}=fixture()
 const before=makeMesh(im,packLabels(im,labels))
 labels[28+12*im.W]=2
 labels[26+12*im.W]=2
 const after=makeMesh(im,packLabels(im,labels))
 const left=parseMesh(before,im),right=parseMesh(after,im)
 assert.notDeepEqual(left[0].xy,right[0].xy)
 assert.deepEqual(left.at(-1).xy,right.at(-1).xy)
 assert.equal(left.at(-1).area,right.at(-1).area)
})
test('the permitted image border can be included in the mesh',()=>{
 const {im,labels}=fixture()
 for(let y=2;y<im.H-2;y+=2)for(let x=2;x<im.W-2;x+=2){
  labels[x+y*im.W]=1+Math.floor((x-2)/26)+4*Math.floor((y-2)/26)
 }
 const seg=packLabels(im,labels)
 const next=makeMesh(im,seg)
 assert.equal(topology(next,im).empty,0)
 assert.equal(parseMesh(next,im).length,16)
})
