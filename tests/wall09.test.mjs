import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const files=['engine','volume','poly','correct','fill','seg']
const src=files.map(f=>readFileSync(new URL('../'+f+'.js',import.meta.url),'utf8')).join('\n')
const {segment,packLabels,correct,scanPoly,editLattice,reviewSmallCells}=Function(src+'\nreturn {segment,packLabels,correct,scanPoly,editLattice,reviewSmallCells}')()
const poly=[[10,10],[180,10],[180,180],[10,180]]
function example(amplitude=184,sigma=.12){
 const W=190,H=190,signal=new Uint8Array(W*H).fill(32)
 const quality=new Float32Array(W*H).fill(1)
 // The test band at x=81 connects the same walls (y=51 and y=81)
 // for every image. Only its transverse profile changes.
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  let v=32
  if(x>=51&&x<=111&&y>51&&y<81)
   v+=amplitude*Math.exp(-.5*((x-81)*.2/sigma)**2)
  if((x!==81||y<51||y>81)&&x>=21&&x<=171&&(x-21)%30===0||
     y>=21&&y<=171&&(y-21)%30===0)v=216
  signal[y*W+x]=Math.round(v)
 }
 return {W,H,s:.2,signal,quality}
}
const left=[66,66],right=[96,66]
const id=(g,x,y)=>g.labels[x+190*y]
function pair(g){return [id(g,...left),id(g,...right)]}

// Baseline results from the original 0.8 watershed and local correction.
// Range containment is a separate step after the raw labels are generated.
test('a weak saddle below the original cut does not create an extra basin',()=>{
 const im=example(11,.22),g=segment(im,{poly}),[a,b]=pair(g)
 assert.equal(g.cells.length,24)
 assert(a&&a===b)
 assert(!('weakRecovered' in g.segStats))
 assert(editLattice(im).disk(g.cells[a-1].list))
})
test('no post-watershed merge is made based on the width of the band',()=>{
 for(const im of [example(),example(65,.94),example(167,.95)]){
  const copy=im.signal.slice(),g=segment(im,{poly}),[a,b]=pair(g)
  assert.deepEqual(im.signal,copy)
  assert.equal(g.cells.length,25)
  assert(a&&b&&a!==b)
  assert(!('wallMerged' in g.segStats))
  for(const j of [a,b])assert(editLattice(im).disk(g.cells[j-1].list))
 }
})
test('a stable small cell is retained and flagged',()=>{
 const im=example()
 for(let y=52;y<81;y++)im.signal[y*im.W+55]=220
 const g=segment(im,{poly})
 assert(g.segStats.tinyReviewed>0)
 const a=id(g,54,66)
 assert(a&&g.cells[a-1].flags.includes('偏小'))
})
test('the extra small-cell review flags an unclear lumen without changing labels',()=>{
 const im=example(),g=segment(im,{poly}),a=id(g,54,66)
 const small=g.cells[a-1]
 small.area=5
 const labels=g.labels.slice()
 im.signal.fill(65)
 assert.equal(reviewSmallCells(im,g,g.cells),1)
 assert(small.flags.includes('小格胞腔不清')&&small.flags.includes('偏小'))
 assert.deepEqual(g.labels,labels)
})
test('clicking a weak boundary follows the old score and a manual cut still works',()=>{
 const im=example(11,.22),g=segment(im,{poly}),opts={mask:scanPoly(im,poly)}
 const before=g.labels.slice()
 assert.throws(()=>correct(im,g.labels,'auto',[left],opts),/没有检测到更可靠的边界/)
 const cut=correct(im,g.labels,'cut',[[81,48],[81,84]],opts)
 assert.equal(packLabels(im,cut).cells.length,25)
 assert.deepEqual(g.labels,before)
})
test('a broad bright band does not force a merge on local correction',()=>{
 for(const im of [example(65,.94),example(167,.95)]){
  const g=segment(im,{poly}),opts={mask:scanPoly(im,poly)}
  const labels=correct(im,g.labels,'auto',[left],opts)
  const updated=packLabels(im,labels),[a,b]=pair(updated)
  assert.equal(updated.cells.length,25)
  assert(a&&b&&a!==b)
 }
})
