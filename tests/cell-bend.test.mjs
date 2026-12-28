import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const read=file=>readFileSync(new URL(file,import.meta.url),'utf8')
const {bend,wall,lattice}=Function(['../seg.js','../correct.js','../cell-bend.js'].map(read).join('\n')+
  '\nreturn {bend:bendCellLabels,wall:skippedOutline,lattice:editLattice}')()

function sample(xy){
 const sides=xy.map(([x,y],i)=>Math.hypot(x-xy[(i+1)%xy.length][0],y-xy[(i+1)%xy.length][1]))
 const step=sides.reduce((a,b)=>a+b)/12
 let edge=0,base=0
 return Array.from({length:12},(_,j)=>{
  const arc=j*step
  while(arc>base+sides[edge])base+=sides[edge++]
  const a=xy[edge],b=xy[(edge+1)%xy.length],t=(arc-base)/sides[edge]
  return a.map((x,i)=>x*(1-t)+b[i]*t)
 })
}
function fixture(W=128){
 const im={W,H:W,s:.21,quality:new Float32Array(W*W).fill(1)}
 const labels=new Int32Array(W*W)
 for(let y=4;y<124;y+=2)for(let x=4;x<124;x+=2)
  labels[y*W+x]=1+Math.floor((x-4)/40)+3*Math.floor((y-4)/40)
 return {im,labels}
}
function anchors({im,labels},id){
 return sample(wall(lattice(im).group(labels,new Set([id])).get(id),im.W))
}
const move=(point,steps)=>({point,steps})
function run(grid,id,moves,opts={},points=anchors(grid,id)){
 return bend(grid.im,grid.labels,{id,points,moves,stepPx:2},opts)
}
function checkedGraph(im,lab){
 const {dirs,disk,group}=lattice(im)
 const map=group(lab),adj=[]
 for(const [id,list] of map){
  assert(disk(list),'all cells must remain disks')
  const ids=new Set()
  for(const j of list)for(const d of dirs)if(lab[j+d]!==id)ids.add(lab[j+d])
  adj.push([id,[...ids].sort((a,b)=>a-b)])
 }
 return adj.sort((a,b)=>a[0]-b[0])
}
function diffs(before,after){
 const indices=[]
 for(let j=0;j<before.length;j++)if(before[j]!==after[j])indices.push(j)
 return indices
}

test('a single local adjustment touches a short arc, preserves all neighbours and never mutates the source',()=>{
 const grid=fixture(),{im,labels}=grid,{W}=im
 const pts=anchors(grid,5),original=labels.slice(),graph=checkedGraph(im,labels)
 for(let point=1;point<=12;point++)for(const steps of [-1,1]){
  const changed=run(grid,5,[move(point,steps)])
  const ids=diffs(original,changed)
  assert(ids.length>0&&ids.length<25)
  assert.deepEqual(checkedGraph(im,changed),graph)
  assert.deepEqual(labels,original)
  const [x,y]=pts[point-1]
  for(const j of ids){
   assert.equal((steps>0?changed:labels)[j],5)
   assert(Math.hypot(j%W-x,Math.floor(j/W)-y)<19)
  }
 }
})
test('an arc wrapping across anchor 12 can bow both ways with intermediate displacements',()=>{
 const grid=fixture(),{im,labels}=grid
 const moves=[move(12,-1),move(1,-2),move(2,1),move(3,2)]
 const out=run(grid,5,moves)
 const ids=diffs(labels,out)
 assert(ids.some(j=>labels[j]===5)&&ids.some(j=>out[j]===5))
 assert.deepEqual(checkedGraph(im,out),checkedGraph(im,labels))
 const alternate=anchors(grid,5).reverse()
 const reversed=run(grid,5,moves.map(({point,steps})=>move(13-point,steps)),{},alternate)
 assert.deepEqual(out,reversed)
 const delta=n=>diffs(labels,run(grid,5,[move(3,n)])).length
 assert(delta(3)>delta(2)&&delta(2)>delta(1))
})
test('outer edits preserve the exterior, respect the selected region and skip invalid quality samples',()=>{
 const grid=fixture(),{im,labels}=grid,pts=anchors(grid,1)
 const index=pts.findIndex(([x,y])=>x<5&&y>8&&y<36)+1
 assert(index>0)
 const moves=[move(index,1)]
 const out=run(grid,1,moves)
 const ids=diffs(labels,out)
 assert(ids.every(j=>labels[j]===0&&out[j]===1))
 assert.deepEqual(checkedGraph(im,out),checkedGraph(im,labels))
 const mask=new Uint8Array(labels.length)
 assert.throws(()=>run(grid,1,moves,{mask}),/网格|选区/)
 for(const j of ids)im.quality[j]=0
 assert.throws(()=>run(grid,1,moves),/网格|选区/)
})
test('invalid, disconnected or stale requests fail without returning a partial edit',()=>{
 const grid=fixture(),{labels,im}=grid,points=anchors(grid,5),old=labels.slice()
 for(const moves of [[],[move(1,0)],[move(13,1)],[move(1,1),move(1,2)],[move(1,-4)],
  [move(1,1),move(5,1)],[move(1.5,1)],[move(1,1.5)],[move(11,1),move(12,1),move(1,2),move(2,2),move(3,1)]]){
  assert.throws(()=>run(grid,5,moves))
 }
 assert.throws(()=>run(grid,5,[move(1,1)],{},anchors(grid,6)),/锚点/)
 assert.throws(()=>run(grid,5,[move(1,1)],{},points.map(([x,y])=>[x+4,y])),/锚点/)
 assert.throws(()=>bend(im,labels,{id:5,points,moves:[move(1,1)],stepPx:12}),/参数/)
 assert.deepEqual(labels,old)
})
test('large relative deformations are refused even when still connected',()=>{
 const im={W:64,H:64,s:.21},labels=new Int32Array(64*64)
 for(let y=24;y<38;y+=2)for(let x=24;x<38;x+=2)labels[y*64+x]=1
 assert.throws(()=>run({im,labels},1,[1,2,3,4].map(p=>move(p,3))),/面积/)
})
