import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {inflateRawSync} from 'node:zlib'

const cv=createRequire(import.meta.url)('../vendor/opencv.js')
await new Promise(done=>cv.then(()=>done()))

// Record the actual polygon paint operations, independently of the color lookup.
class TraceCanvas{
 constructor(){this.panels=[]}
 getContext(){return this}
 rect(){this.panels.push({fills:[],outlines:0})}
 fill(){this.panels.at(-1).fills.push(this.fillStyle)}
 stroke(){this.panels.at(-1).outlines++}
 createImageData(w,h){return {data:new Uint8ClampedArray(4*w*h)}}
 convertToBlob(){return this.panels}
 beginPath(){} lineTo(){} closePath(){} clip(){} save(){} restore(){}
 fillRect(){} fillText(){} drawImage(){} putImageData(){}
}
const src=['engine','volume','poly','correct','fill','seg','mesh','containment','temporal','export','fig']
 .map(name=>readFileSync(new URL('../'+name+'.js',import.meta.url),'utf8')).join('\n;\n')
const {samContains,checkedMesh,packLabels,parseMesh,reversePairs,checkTwoToOne,summarize,heatValue,figure,book}=
 Function('cv','OffscreenCanvas',src+'\nreturn {samContains,checkedMesh,packLabels,parseMesh,reversePairs,checkTwoToOne,summarize,heatValue,figure,book}')(cv,TraceCanvas)
const box=(x0,y0,x1,y1)=>[[x0,y0],[x1,y0],[x1,y1],[x0,y1]]

test('a concave SAM can exclude the interior of a wall whose endpoints and midpoint are in range',()=>{
 // The notch is deliberately off centre to defeat tests of just the midpoint.
 const region=[[0,0],[3,0],[3,5],[4,5],[4,0],[12,0],[12,12],[0,12]]
 const across=box(1,2,11,9)
 for(const polygon of [region,region.toReversed()]){
  const inside=samContains(polygon)
  assert(inside(box(1,2,2,9)))
  assert(inside(box(5,2,11,9)))
  assert(!inside(across))
  assert(!inside(across.toReversed()))
  assert(inside(box(1,5,11,9)),'a collinear wall may touch the notch')
  assert(!inside(box(1,4.9999,11,9)))
 }
})
test('vertex tangency is permitted but even a subpixel crossing is rejected',()=>{
 const inside=samContains([[0,0],[4,0],[5,3.125],[6,0],[10,0],[10,10],[0,10]])
 assert(inside(box(1,3.125,9,7)))
 assert(inside(box(1,3.1251,9,7)))
 assert(!inside(box(1,3.1249,9,7)))
 assert(inside(box(0,5,10,10)))
 assert(!inside(box(0,5,10.0001,10)))
 assert(!inside([[0,0],[10,10]]))
})

function tiles(){
 const W=104,H=104,N=W*H,labels=new Int32Array(N)
 const im={W,H,L:40,s:.2,dz:.5,ht:new Float32Array(N).fill(5),quality:new Float32Array(N).fill(1),
  proj:Float32Array.from({length:N},(_,j)=>10+j%W),signal:new Uint8Array(N).fill(30)}
 for(let y=8;y<88;y+=2)for(let x=8;x<88;x+=2)
  labels[x+W*y]=1+Math.floor((x-8)/20)+4*Math.floor((y-8)/20)
 const seg=packLabels(im,labels)
 seg.cells.forEach((c,k)=>{c.flags=['original '+(k+1)]})
 return {im,seg}
}
test('filter whole cells by final mesh, preserve surviving labels and flags, and reject out-of-bounds edits',()=>{
 const {im,seg}=tiles(),roi=box(10,1,100,100),old=seg.labels.slice()
 // Every original centre is inside but all four left walls cross the boundary.
 assert(seg.cells.every(c=>c.xs>10))
 seg.dropped=[{xy:box(2,10,20,15)},{xy:box(80,90,93,97)}]
 assert.throws(()=>checkedMesh(im,seg,roi,false),/超出 SAM/)
 assert.deepEqual(seg.labels,old)
 const {seg:final,mesh,rows}=checkedMesh(im,seg,roi,true)
 assert.deepEqual(seg.labels,old)
 assert.equal(final.segStats.excluded,4)
 assert.equal(final.segStats.pending,1)
 assert.deepEqual(final.dropped,[seg.dropped[1]])
 assert.equal(rows.length,12)
 assert.deepEqual(parseMesh(mesh,im),rows)
 assert(rows.every(r=>samContains(roi)(r.xy)))
 for(let j=0;j<old.length;j++){
  const original=old[j],col=(original-1)%4
  const id=final.labels[j]
  if(!original||col===0)assert.equal(id,0)
  else{
   assert.equal(id,3*Math.floor((original-1)/4)+col)
   assert(final.cells[id-1].flags.includes('original '+original))
  }
 }
 assert.throws(()=>checkedMesh(im,seg,box(36,1,100,100),true),/不足 10/)
})

// Rows are late labels, columns are early labels. Zero denotes the background.
function overlaps({left=65,right=20,other=0,missed=0,area=90}={}){
 const early=[{id:1,area:70},{id:2,area:20}]
 const late=[{id:1,best:1,second:2,secondOverlap:right/100,area,parent:1,reasons:[]},{id:2,area:8}]
 const tab=Uint32Array.of(0,0,missed,100-left-right,left,right,0,5,other)
 return reversePairs(early,late,tab,[0,left+5,right+other+missed],[0,100,5+other],3)
}
test('2 to 1 requires both early labels to prefer the same target, significant area and joint coverage',()=>{
 assert.deepEqual(overlaps(),[{a:1,b:2,late:1,coverA:65/70,coverB:1,share:.85,growth:1}])
 assert.deepEqual(overlaps({other:20}),[]) // equal coverage must not depend on label order
 assert.deepEqual(overlaps({other:21}),[]) // 20/41 still clears the per-cell threshold
 assert.deepEqual(overlaps({missed:23}),[])
 assert.deepEqual(overlaps({left:54}),[])
 assert.deepEqual(overlaps({left:84,right:5}),[])
 assert.deepEqual(overlaps({area:240}),[])
})
function temporal({adjacent=true,poor=false,sigma=.15}={}){
 const W=100,H=80,labels=new Int32Array(W*H),signal=new Uint8Array(W*H)
 for(let j=0;j<labels.length;j++){
  const x=j%W,y=Math.floor(j/W)
  signal[j]=Math.round(30+60*Math.exp(-.5*((x-49)*.2/sigma)**2))
  if(!(x%2||y%2)&&x>10&&x<90&&y>10&&y<70)labels[j]=x<49?1:x>55||adjacent?2:0
 }
 const result={meta:{poor},reverse:overlaps(),late:[{id:1,parent:1,reasons:[]}]}
 const cells=[{labels,cells:[{flags:[]},{flags:[]}]},{cells:[{flags:[]}]}]
 return {result,cells,im:{W,H,s:.2,signal}}
}
test('2 to 1 flags both frames identically regardless of the intensity profile',()=>{
 let first
 for(const sigma of [.15,.94]){
  const {result,cells,im}=temporal({sigma})
  const labels=cells[0].labels.slice()
  const found=checkTwoToOne(result,cells,im)
  assert.equal(found.length,1)
  assert(!('wall' in found[0]))
  if(first)assert.deepEqual(found,first)
  first=found
  assert(result.late[0].reasons.some(reason=>reason.includes(found[0].reason)))
  assert(cells.every(g=>g.cells.every(c=>c.flags.some(f=>f.includes(found[0].reason)))))
  assert.deepEqual(labels,cells[0].labels)
 }
})
test('a tiny early cell with strong two-to-one evidence prioritizes checking a false wall',()=>{
 const {result,cells,im}=temporal()
 cells[0].cells[1].flags.push('偏小')
 result.reverse[0].share=.93
 const [p]=checkTwoToOne(result,cells,im)
 assert.equal(p.suspect,true)
 assert.match(p.reason,/0 h 有小格.*假壁/)
})
test('nonadjacent cells and weakly registered frames leave links and flags alone',()=>{
 for(const opts of [{adjacent:false},{poor:true}]){
  const {result,cells,im}=temporal(opts),before=structuredClone({result,cells})
  assert.deepEqual(checkTwoToOne(result,cells,im),[])
  assert.deepEqual({result,cells},before)
 }
})

test('tracking blocks a two-to-one mother before computing family sizes',()=>{
 // Geometry is already aligned. Exercise the real raster, overlap, flags and
 // assignment with no dependency on a numerical registration optimum.
 const register=Function('cv',src+`
  coarse=(_,paths)=>({meta:{score:1},paths})
  deform=(_,paths)=>paths
  return track`)(cv)
 for(const adjacent of [true,false]){
  const {im,cells}=temporal({adjacent})
  const early=[{id:1,area:70,path:box(0,0,7,10)},{id:2,area:30,path:box(7,0,10,10)}]
  const late=[{id:1,area:100,path:box(0,0,10,10)}]
  const result=register(early,late,()=>{},partial=>checkTwoToOne(partial,cells,im))
  assert.equal(result.meta.poor,false)
  assert.equal(result.reverse.length,1)
  assert(result.late[0].overlap>.6)
  assert.equal(result.conflicts.length,adjacent?1:0)
  assert.equal(result.late[0].parent,adjacent?null:1)
  assert.equal(result.late[0].growth,adjacent?undefined:100/70)
 }
})

function family(){
 const cell=(id,area)=>({id,area,xy:box(id,2,id+1,4),center:[id,3,0],reasons:[]})
 const early=[20,30,40].map((area,i)=>cell(i+1,area))
 const late=[10,15,30,45].map((area,i)=>({...cell(i+1,area),parent:[1,1,2,null][i]}))
 const d={early,late,meta:{poor:false},conflicts:[]}
 summarize(d)
 return d
}
test('rate uses every late cell, means are independent and relinking clears stale asymmetry',()=>{
 const d=family()
 assert.equal(d.rate,1/4)
 assert.equal(d.linked,3)
 assert.deepEqual(d.means,[30,25])
 assert.equal(d.early[0].asy,.2)
 d.late[3].parent=1
 summarize(d)
 assert.equal(d.rate,0)
 assert.equal(d.early[0].asy,undefined)
 assert.equal(heatValue('asy',d.late[0],d),null)
 assert.equal(heatValue('proliferation',d.late[0],d),3)
 d.late=[]
 summarize(d)
 assert.equal(d.rate,null)
 assert.deepEqual(d.means,[30])
})
test('the overview spreadsheet uses the right rows for mean areas and division fraction',async()=>{
 const d=family()
 const im={W:10,H:10,s:.2,poly:box(0,0,9,9),alerts:[],pockets:[],meshStats:{junctions:0}}
 const bytes=Buffer.from(await (await book(d,[im,im])).arrayBuffer())
 // Read the actual compressed worksheet, including cached formula values.
 let pos=0,xml
 while(bytes.readUInt32LE(pos)===0x04034b50){
  const length=bytes.readUInt16LE(pos+26),start=pos+30+length+bytes.readUInt16LE(pos+28)
  const end=start+bytes.readUInt32LE(pos+18)
  if(bytes.toString('utf8',pos+30,pos+30+length)==='xl/worksheets/sheet1.xml'){
   xml=inflateRawSync(bytes.subarray(start,end)).toString()
   break
  }
  pos=end
 }
 assert(xml)
 assert(xml.includes('<f>AVERAGE(size!B2:B4)</f><v>30</v>'))
 assert(xml.includes('<f>AVERAGE(parents!D2:D5)</f><v>25</v>'))
 assert(xml.includes('COUNT(asy!A:A)/COUNT(parents!A:A),0)</f><v>0.25</v>'))
})
test('proliferation and asymmetry color only late cells with the same value for siblings',async()=>{
 const d=family(),im={W:10,H:10,s:.2,signal:new Uint8Array(100)}
 for(const mode of ['proliferation','asy','asy-0.45']){
  const values=rows=>rows.map(r=>heatValue(mode,r,d))
  assert.deepEqual(values(d.early),[null,null,null])
  assert.deepEqual(values(d.late),mode==='proliferation'?[2,2,1,null]:[.2,.2,null,null])
  const [left,right]=await figure(mode,d,[im,im])
  assert.equal(left.outlines,3)
  assert.deepEqual(left.fills,[])
  assert.equal(right.outlines,4)
  assert.equal(right.fills.length,4)
  assert.equal(right.fills[0],right.fills[1])
  assert.notEqual(right.fills[0],right.fills[3])
  assert.equal(right.fills[2]===right.fills[3],mode!=='proliferation')
 }
 for(const mode of ['size','size-merge']){
  const panels=await figure(mode,d,[im,im])
  assert.equal(panels.length,1)
  assert.equal(panels[0].fills.length,3)
 }
})
