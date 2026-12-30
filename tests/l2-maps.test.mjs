import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const l2Maps=Function(readFileSync(new URL('../l2-maps.js',import.meta.url),'utf8')+'\nreturn l2Maps')()
function source(){
 return {W:3,H:2,L:9,s:.1325,dz:.5,offset:0,reverse:false,name:'/private/path/Image.tif',layer:'L2',
  proj:Float32Array.of(0,2500.75,123.2,8,1,9),signal:Uint8Array.of(5,7,60,12,20,99),
  ht:Float32Array.of(1.5,5,4,3,3,9),quality:Float32Array.of(1,1.2,1,0,1,1),
  confidence:Uint8Array.of(128,127,255,230,1,0),l2Settings:{depth:2.1,thickness:1.1,patches:[{}]}}
}
// Independent reader for the TIFF tags and all values used here.
function decode(buf,bits){
 assert.ok(buf instanceof ArrayBuffer)
 const view=new DataView(buf),u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true)
 assert.equal(u16(0),0x4949);assert.equal(u16(2),42)
 const at=u32(4),count=u16(at),tags={}
 let last=0
 for(let i=0;i<count;i++){
  const p=at+2+12*i,k=u16(p)
  assert.ok(k>last);last=k
  tags[k]=u32(p+8)
  if(k===270)assert.equal(view.getUint8(tags[k]+u32(p+4)-1),0)
 }
 assert.equal(u32(at+2+12*count),0)
 for(const [k,value] of Object.entries({256:3,257:2,258:bits,259:1,262:1,274:1,277:1,278:2,279:bits*6/8,284:1,296:3,339:bits===32?3:1})){
  assert.equal(tags[k],value)
 }
 for(const ptr of [tags[282],tags[283]])assert.ok(Math.abs(10000*u32(ptr+4)/u32(ptr)-.1325)<1e-8)
 assert.equal(tags[273]+tags[279],buf.byteLength)
 const desc=JSON.parse(new TextDecoder().decode(new Uint8Array(buf,tags[270])).split('\0')[0])
 assert.deepEqual([desc.width,desc.height],[3,2])
 assert.equal(desc.pixelSizeUm,.1325)
 return Array.from({length:6},(_,j)=>bits===32?view.getFloat32(tags[273]+j*4,true):view.getUint8(tags[273]+j))
}
test('L2 TIFFs preserve measured zeros, floats, XY ordering, threshold scores and MGXM Z',()=>{
 const im=source(),before=structuredClone(im)
 const maps=Object.fromEntries(l2Maps(im))
 assert.deepEqual(im,before)
 assert.equal(Object.keys(maps).length,4)
 assert.deepEqual(decode(maps['L2-projection.tif'],32),[0,2500.75,Math.fround(123.2),NaN,1,NaN])
 assert.deepEqual(decode(maps['L2-height-um.tif'],32),[1.25,-.5,0,NaN,.5,NaN])
 assert.deepEqual(decode(maps['L2-confidence.tif'],8),[128,127,255,0,1,0])
 for(const buf of Object.values(maps))assert.equal(Buffer.from(buf).includes('private/path'),false)
 const meta=JSON.parse(new TextDecoder().decode(maps['L2-maps.json']))
 assert.deepEqual([meta.width,meta.height],[im.W,im.H])
 assert.match(meta.heightDescription,/interface Z/)
 assert.equal(meta.zStepUm,.5);assert.equal(meta.projectionCenterUm,2.1)
 assert.equal(meta.projectionThicknessUm,1.1);assert.equal(meta.localCorrections,1)
 assert.equal(meta.reversedZ,false)
})
test('reversed stack is not flipped twice, invalid values stay excluded',()=>{
 const im=source()
 im.reverse=true;im.offset=.25;im.ht[2]=NaN;im.proj[4]=Infinity
 const maps=Object.fromEntries(l2Maps(im))
 assert.deepEqual(decode(maps['L2-height-um.tif'],32),[1.5,-.25,NaN,NaN,NaN,NaN])
 assert.deepEqual(decode(maps['L2-confidence.tif'],8),[128,127,0,0,0,0])
 const meta=JSON.parse(new TextDecoder().decode(maps['L2-maps.json']))
 assert.equal(meta.reversedZ,true);assert.match(meta.sourcePlane,/sourcePlanes-1-h/)
 assert.throws(()=>l2Maps({...im,s:0}),/标定/)
 assert.throws(()=>l2Maps({...im,W:4}),/尺寸/)
})
