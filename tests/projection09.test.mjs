import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
const cv=createRequire(import.meta.url)('../vendor/opencv.js')
await new Promise(resolve=>cv.then(()=>resolve()))
const source=['engine.js','poly.js','volume.js','seg.js','dome.js'].map(f=>readFileSync(new URL('../'+f,import.meta.url),'utf8')).join('\n')
const {projectVol,propose,detectSpikes,readTIFF,readCZI,orderedTIFFPages}=Function('cv',source+'\nreturn {projectVol,propose,detectSpikes,readTIFF,readCZI,orderedTIFFPages}')(cv)
function sample(extra=0){
 const W=200,H=200,sx=.25,dz=.5,L=60+extra
 const planes=Array.from({length:L},()=>new Uint8Array(W*H))
 for(let j=0;j<W*H;j++){
  const x=j%W,y=j/W|0,r=Math.hypot(x-W/2,y-H/2)*sx
  const z=extra+4+Math.round(.08*Math.min(r,19)**2)
  const end=extra+49+Math.round(3*Math.sin(x/7)*Math.cos(y/6))
  for(let k=z;k<=end;k++)planes[k][j]=k-z<=8&&(x%18<3||y%18<3)?200:90
 }
 return {W,H,L,sx,dz,planes}
}
test('central padding does not override the smoother dome, and a flipped stack yields identical pixels',()=>{
 const a=sample(15),b={...a,planes:a.planes.slice().reverse()}
 const x=projectVol(a),y=projectVol(b)
 assert(x.orientation.first>x.orientation.last) // distance-only heuristic fails
 assert(x.orientation.topScore-x.orientation.bottomScore>10)
 assert.equal(x.orientation.selected,'top')
 assert.equal(y.orientation.selected,'bottom')
 assert(x.orientation.warning.length)
 assert.deepEqual(x.signal,y.signal)
 assert.deepEqual(x.ht,y.ht)
 const wrong=projectVol(a,{order:'bottom'})
 assert(wrong.reverse)
 assert.equal(wrong.orientation.recommended,'top')
 assert(wrong.orientation.warning.length)
 assert.notDeepEqual(wrong.signal,x.signal)
})
test('symmetric slabs ask for review and an explicit setting takes precedence',()=>{
 const a=sample()
 for(const [i,p] of a.planes.entries())p.fill(i>=9&&i<51?176:0)
 const im=projectVol(a,{order:'bottom'})
 assert(im.reverse)
 assert.equal(im.orientation.topScore,im.orientation.bottomScore)
 assert(im.orientation.warning.length)
 propose(im,{radius:13})
 assert.equal(im.domeInfo.method,'manual-radius')
 assert.equal(im.domeInfo.warning,'')
})
test('an unusually small first groove is flagged for review instead of silently widening the ROI',()=>{
 const W=720,H=720,s=.32,L=100,dz=.5,ht=new Float32Array(W*H)
 for(let j=0;j<ht.length;j++){
  const r=Math.hypot(j%W-W/2,(j/W|0)-H/2)*s
  ht[j]=10+Math.max(0,20-2*Math.abs(r-15))
 }
 const im={W,H,s,L,dz,ht,quality:new Float32Array(W*H).fill(1)}
 propose(im)
 assert(im.domeInfo.radius<20)
 assert.match(im.domeInfo.warning,/偏小/)
})
test('a dark gap cannot bypass the original spike peak cutoff, including with adaptive thresholds',()=>{
 const W=160,H=160,s=.25,L=30,dz=.5,top=new Float32Array(W*H).fill(13)
 const layers=Array.from({length:L},(_,i)=>new Uint8Array(W*H).fill(i>=13?92:0))
 const mid=80*W+80,mask=new Uint8Array(W*H)
 for(let j=0;j<top.length;j++)if(Math.hypot(j%W-80,(j/W|0)-80)<=5){
  top[j]=7;layers[7][j]=60
 }
 detectSpikes(W,H,L,s,dz,top,mask,layers,50)
 assert(!mask.some(Boolean))
 const levels=new Float32Array(W*H).fill(50)
 detectSpikes(W,H,L,s,dz,top,mask,layers,20,levels)
 assert(!mask.some(Boolean))
 for(let j=0;j<top.length;j++)if(top[j]===7)layers[7][j]=180
 detectSpikes(W,H,L,s,dz,top,mask,layers,50)
 assert.equal(mask[mid],1)
 detectSpikes(W,H,L,s,dz,top,mask,layers,100,levels)
 assert.equal(mask[mid],1)
})
function tiff(le){
 const desc='<OME><Pixels SizeZ="2" SizeC="1" SizeT="1"><TiffData IFD="1" FirstZ="0"/><TiffData IFD="0" FirstZ="1"/></Pixels></OME>\0'
 const a=new ArrayBuffer(512),u=new Uint8Array(a),d=new DataView(a)
 const put=(offset,value)=>d.setUint16(offset,value,le),put4=(offset,value)=>d.setUint32(offset,value,le)
 put(0,le?0x4949:0x4d4d);put(2,42);put4(4,8)
 u.set(new TextEncoder().encode(desc),256)
 for(const off of [8,120]){
  const pixel=off===8?470:478
  const rows=[[256,3,2],[257,3,2],[258,3,16],[259,3,1],[262,3,1],[270,2,256],[273,4,pixel],[279,4,8]]
  put(off,rows.length)
  rows.forEach(([tag,type,value],j)=>{
   const p=off+2+j*12
   put(p,tag);put(p+2,type);put4(p+4,type===2?desc.length:1)
   if(type===3)put(p+8,value)
   else put4(p+8,value)
  })
  put4(off+2+rows.length*12,off===8?120:0)
  for(let j=0;j<4;j++)put(pixel+j*2,2000+off+j)
 }
 return a
}
test('TIFF uses explicit first Z rather than page order, supports both byte orders, rejects corrupt or mixed stacks',async()=>{
 for(const le of [true,false]){
  const im=await readTIFF(tiff(le))
  assert.equal(im.L,2)
  assert.deepEqual([...im.planes[0]],[2120,2121,2122,2123])
  assert.deepEqual([...im.planes[1]],[2008,2009,2010,2011])
 }
 const cycle=tiff(true)
 new DataView(cycle).setUint32(8+2+8*12,8,true)
 await assert.rejects(()=>readTIFF(cycle),/索引/)
 for(const desc of ['channels=2','images=3','<Pixels SizeT="2"/>','<TiffData IFD="0"/><TiffData IFD="0" FirstZ="1"/>','<Pixels/><Pixels/>']){
  assert.throws(()=>orderedTIFFPages([1,2],desc))
 }
})
test('CZI disallows interleaved channels even if each Z index appears only once',()=>{
 const a=new ArrayBuffer(32+32+2*320),d=new DataView(a),raw=new Uint8Array(a)
 const put=(offset,value)=>d.setUint32(offset,value,true)
 const text=(offset,s)=>raw.set(new TextEncoder().encode(s),offset)
 text(0,'ZISRAWFILE');put(16,32)
 for(const off of [64,384]){
  text(off,'ZISRAWSUBBLOCK');put(off+16,288);put(off+40,4)
  text(off+48,'DV');put(off+76,4)
  for(const [j,axis] of ['X','Y','Z','C'].entries()){
   const p=off+80+j*20
   text(p,axis);put(p+4,j===2&&off===64?1:0);put(p+8,j<2?2:1);put(p+16,j<2?2:1)
  }
  raw[off+288]=off===64?55:77
 }
 assert.deepEqual(readCZI(a).planes.map(v=>v[0]),[77,55])
 put(384+80+3*20+4,1)
 assert.throws(()=>readCZI(a),/通道/)
})
