import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const file=f=>new URL(f,import.meta.url)
const read=f=>readFileSync(file(f),'utf8')
const {segment,scanPoly,packLabels,editLattice,skippedOutline,refine}=Function(
 ['../engine.js','../poly.js','../volume.js','../correct.js','../fill.js','../seg.js'].map(read).join('\n')+
 '\nreturn {segment,scanPoly,packLabels,editLattice,skippedOutline,refine:refineWatershed}')()
const selection=[[20,20],[196,20],[196,196],[20,196]]
function grid(){
 const W=220,H=220,N=W*H
 const im={W,H,s:.2,signal:new Uint8Array(N).fill(32),quality:new Float32Array(N).fill(1)}
 const borders=[21,31,51,71,91,111,131,191]
 for(let y=0;y<H;y++)for(let x=0;x<W;x++)if(borders.includes(x)||borders.includes(y))im.signal[x+y*W]=220
 return im
}
function validate(im,seg,poly){
 const roi=scanPoly(im,poly),{disk}=editLattice(im)
 let total=0
 for(const [i,c] of seg.cells.entries()){
  assert(disk(c.list))
  assert(skippedOutline(c.list,im.W))
  assert(roi[Math.round(c.ys)*im.W+Math.round(c.xs)])
  for(const j of c.list){
   assert.equal((j%im.W)%2,0)
   assert.equal((j/im.W|0)%2,0)
   assert.equal(seg.labels[j],i+1)
   total++
  }
 }
 assert.equal(total,seg.labels.reduce((a,id)=>a+Number(id>0),0))
}
test('small and unusually large cells with supported walls survive, background stays out',()=>{
 const im=grid(),poly=selection.map(p=>p.slice())
 const seg=segment(im,{poly})
 assert.deepEqual(poly,selection)
 assert.equal(seg.cells.length,49)
 assert.equal(seg.labels[194+194*im.W],0)
 const areas=seg.cells.filter(c=>c.flags.length).map(c=>[c.area,c.flags])
 assert.deepEqual(areas,[[4,['偏小']],[144,['偏大']]])
 assert.equal(seg.segStats.retained,2)
 assert.equal(seg.segStats.rounds,2)
 assert.equal(seg.segStats.pending,0)
 validate(im,seg,poly)
 // Accept a complete cell centred in the selection even if its rim crosses it.
 const tight=[[25,25],[141,25],[141,141],[25,141]]
 const clipped=segment(im,{poly:tight})
 assert.equal(clipped.cells.length,36)
 assert(clipped.labels[22+22*im.W]>0)
 assert.equal(clipped.labels[138+138*im.W],0)
 validate(im,clipped,tight)
})
test('weak but broad basins are reviewable and uncertain specks remain locatable',()=>{
 const im=grid()
 for(const [lo,hi,value] of [[21,31,52],[51,71,47]]){
  for(let y=lo;y<=hi;y++)for(let x=lo;x<=hi;x++){
   if(im.signal[x+y*im.W]===220)im.signal[x+y*im.W]=value
  }
 }
 const seg=segment(im,{poly:selection})
 assert.equal(seg.cells.length,48)
 assert.equal(seg.labels[26+26*im.W],0)
 assert.equal(seg.segStats.pending,1)
 const [drop]=seg.dropped
 assert.equal(drop.xs,26)
 assert.equal(drop.ys,26)
 assert(drop.xy.length>3)
 assert.match(drop.reason,/壁/)
 const weak=seg.labels[60+60*im.W]
 assert(weak>0)
 assert(seg.cells[weak-1].flags.includes('弱壁'))
 validate(im,seg,selection)
 im.signal.fill(32)
 assert.throws(()=>segment(im,{poly:selection}),/闭合细胞太少/)
})
test('rejects noise fragments while retaining a full field of small cells',()=>{
 const im=grid(),{W,H,signal}=im
 let seed=37
 for(let i=0;i<signal.length;i++)signal[i]=255*((seed=seed*16807%2147483647)/2147483647)
 for(let round=0;round<=2;round++){
  if(round!==1)assert.throws(()=>segment(im,{poly:selection}),/闭合细胞太少/)
  const copy=signal.slice()
  for(let i=W+1;i<signal.length-W-1;i++)signal[i]=(copy[i]+copy[i-1]+copy[i+1]+copy[i-W]+copy[i+W])/5
 }
 for(let y=0;y<H;y++)for(let x=0;x<W;x++)signal[y*W+x]=x%10===1||y%10===1?212:24
 const seg=segment(im,{poly:selection})
 assert(seg.cells.length>250)
 assert(seg.cells.every(c=>c.flags.includes('偏小')))
 validate(im,seg,selection)
})
function halves(){
 const W=64,H=64,N=W*H
 const im={W,H,s:.2,quality:new Float32Array(N).fill(1),signal:new Uint8Array(N).fill(40)}
 const labels=new Int32Array(N),mask=new Uint8Array(N).fill(1)
 const box={x0:6,x1:56,y0:6,y1:56}
 for(let y=6;y<=56;y+=2)for(let x=6;x<=56;x+=2)labels[x+y*W]=x<=30?1:2
 const at=(x,y)=>x+y*W
 const run=()=>{
  const stats=refine(im,labels,packLabels(im,labels).cells,mask,box)
  assert.equal(packLabels(im,labels).cells.length,2)
  return stats
 }
 return {at,im,mask,labels,run}
}
test('repairs a tiny enclosed gap only during initial segmentation',()=>{
 const {at,im,labels,run}=halves()
 const j=at(30,30)
 labels[j]=0
 assert.equal(run().filled,1)
 assert(labels[j]>0)
 labels[j]=0
 assert.equal(packLabels(im,labels).labels[j],0,'manual deletion must survive repacking')
})
test('open, large, unsupported and out-of-ROI gaps remain empty',()=>{
 for(const kind of ['open','large','missing','outside']){
  const {at,im,mask,labels,run}=halves()
  const j=at(30,30)
  labels[j]=0
  if(kind==='missing')im.quality[j]=0
  if(kind==='outside')mask[j]=0
  if(kind==='open')for(let y=6;y<=30;y+=2)labels[at(30,y)]=0
  if(kind==='large')for(let y=24;y<=36;y+=2)for(let x=28;x<=32;x+=2)labels[at(x,y)]=0
  assert.equal(run().filled,0,kind)
  assert.equal(labels[j],0)
 }
})
test('rounds an unsupported spur but respects membrane evidence at the same vertex',()=>{
 for(const ridge of [false,true]){
  const {at,im,labels,run}=halves()
  const j=at(32,30)
  labels[j]=1
  if(ridge){
   for(const d of editLattice(im).dirs)if(labels[j+d]===2)im.signal[j+d/2]=250
  }
  const stats=run()
  assert.equal(stats.rounds,2)
  assert.equal(labels[j],ridge?1:2)
  if(!ridge)assert(stats.refined>0)
 }
})
