import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
const cv=createRequire(import.meta.url)('../vendor/opencv.js')
await new Promise(ok=>cv.then(()=>ok()))
const src=['poly','alignment-worker'].map(f=>readFileSync(new URL('../'+f+'.js',import.meta.url),'utf8')).join('\n')
const {estimateViewRotation}=Function('cv',src+'\nreturn {estimateViewRotation}')(cv)

function fixture(angle=0,s=.25,magnification=1,shift=0){
 const W=374,H=358,cx=W/2,cy=H/2
 const cos=Math.cos(angle*Math.PI/180),sin=Math.sin(angle*Math.PI/180)
 const poly=Array.from({length:30},(_,k)=>[cx+30/s*Math.cos(k*Math.PI/15),cy+30/s*Math.sin(k*Math.PI/15)])
 const signal=Uint8Array.from({length:W*H},(_,j)=>{
  const u=((j%W-cx)*s-shift)/magnification,v=(((j/W|0)-cy)*s+shift/2)/magnification
  const x=cos*u+sin*v,y=-sin*u+cos*v
  return 95+39*Math.sin(x+.04*y*y)+35*Math.cos(y+.01*x*x)+20*Math.cos(.12*x*y)
 })
 return {W,H,poly,signal,s}
}
test('estimate clockwise 0 h canvas rotation, accounting for translation, growth and unequal voxel sizes',()=>{
 const early=fixture(),backup=structuredClone(early)
 for(const angle of [0,39.25,-131.5,179.5]){
  const late=fixture(angle,.29,1.12,3),old=structuredClone(late)
  const m=estimateViewRotation(early,late)
  assert(!m.weak,JSON.stringify(m))
  assert(Math.abs((m.angle-angle+540)%360-180)<=1,JSON.stringify(m))
  assert.deepEqual(early,backup)
  assert.deepEqual(late,old)
 }
})
test('flat or rotationally ambiguous texture leaves the original view in place',()=>{
 const blank=fixture()
 blank.signal.fill(60)
 assert.deepEqual(estimateViewRotation(blank,blank),{angle:0,weak:true,score:0})
 const rings=fixture()
 for(let j=0;j<rings.signal.length;j++){
  const {W,H}=rings
  rings.signal[j]=120+100*Math.sin(.25*Math.hypot(j%W-W/2,(j/W|0)-H/2))
 }
 const ambiguous=estimateViewRotation(rings,rings)
 assert(ambiguous.weak&&ambiguous.angle===0)
})
