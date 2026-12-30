import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
const cv=createRequire(import.meta.url)('../vendor/opencv.js')
await new Promise(done=>cv.then(()=>done()))
const src=['engine','volume','poly','correct','fill','seg','mesh','containment','l2-worker']
 .map(n=>readFileSync(new URL('../'+n+'.js',import.meta.url),'utf8')).join('\n;\n')
const {packLabels,supportedL2Cells,checkedMesh,markL2Cells}=
 Function('cv',src+'\nreturn {packLabels,supportedL2Cells,checkedMesh,markL2Cells}')(cv)
function tiles(){
 const W=104,H=104,N=W*H,labels=new Int32Array(N)
 const im={layer:'L2',offset:0,W,H,L:40,s:.2,dz:.5,ht:new Float32Array(N).fill(5),
  quality:new Float32Array(N).fill(1),confidence:new Uint8Array(N).fill(254),
  proj:Float32Array.from({length:N},(_,j)=>10+j%W),signal:new Uint8Array(N).fill(30)}
 for(let y=8;y<88;y+=2)for(let x=8;x<88;x+=2)
  labels[x+W*y]=1+Math.floor((x-8)/20)+4*Math.floor((y-8)/20)
 return {im,seg:packLabels(im,labels)}
}
test('L2 unmeasured interior is a gap, never a wall at the bottom of the stack',()=>{
 const {im,seg}=tiles(),roi=[[2,2],[98,2],[98,98],[2,98]]
 const before=seg.labels.slice()
 for(let y=35;y<41;y++)for(let x=35;x<41;x++){
  const j=y*im.W+x
  im.ht[j]=im.L;im.quality[j]=im.confidence[j]=0
 }
 assert.throws(()=>supportedL2Cells(im,seg,false),/无有效/)
 const filtered=supportedL2Cells(im,seg,true)
 assert.equal(filtered.cells.length,15)
 assert.equal(filtered.segStats.missingLayer,1)
 assert.deepEqual(seg.labels,before)
 const {mesh,rows}=checkedMesh(im,filtered,roi,true)
 assert.equal(rows.length,15)
 const d=new DataView(mesh)
 for(let i=0;i<d.getUint32(17,true);i++)
  assert.equal(d.getFloat64(21+46*i+16,true),7.25)
})
test('L2 marks a cell at the 20% boundary without removing or relabeling it',()=>{
 const {im,seg}=tiles()
 for(const [i,n] of [[0,20],[1,19]])for(const j of seg.cells[i].list.slice(0,n))im.confidence[j]=127
 markL2Cells(im,{seg})
 assert.deepEqual(seg.cells[0].flags,['L2 界面待查'])
 assert(!seg.cells[1].flags)
 assert.equal(seg.cells.length,16)
})
