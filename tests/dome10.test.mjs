import assert from 'node:assert/strict'
import test from 'node:test'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
const cv=createRequire(import.meta.url)('../vendor/opencv.js')
await new Promise(ok=>cv.then(()=>ok()))
const src=['engine','poly','volume','seg','dome']
 .map(f=>readFileSync(new URL('../'+f+'.js',import.meta.url),'utf8')).join('\n')
const {propose,validPoly}=Function('cv',src+'\nreturn {propose,validPoly}')(cv)

// Known asymmetric boundary in physical units. Tilt moves the visible apex
// without moving the actual groove. The outer organ has another groove.
function specimen({radius=31,s=.31,gap=0,hole=0,tilt=0,noise=0,ellipse=false}={}){
 const W=624,H=552,L=150,dz=.5,ht=new Float32Array(W*H)
 const quality=new Float32Array(W*H).fill(1),signal=new Uint8Array(W*H)
 const cx=W/2+13,cy=H/2-12
 const R=a=>radius*(ellipse?1/Math.hypot(Math.cos(a)/1.4,Math.sin(a)/.7):
   1+.2*Math.cos(2*a-.5)+.11*Math.sin(3*a+.3)-.08*Math.cos(4*a+.3))
 for(let j=0;j<ht.length;j++){
  const x=(j%W-cx)*s,y=(Math.floor(j/W)-cy)*s,a=Math.atan2(y,x),r=Math.hypot(x,y),d=r-R(a)
  let z=d<=0?12+13*(r/R(a))**2:25-Math.min(8,d*.85)
  if(d>9.4)z=17+Math.max(0,10-Math.abs(d-22)*.8)
  if(Math.abs(a)<gap&&d>0)z=25+Math.min(10,d*.6)
  z+=tilt*(x+y*.5)+noise*Math.cos(x*1.1)*Math.sin(y*.9)
  if(Math.abs(a)<hole&&r>radius*.6&&r<radius*.88){z=L*dz;quality[j]=0}
  ht[j]=z/dz
  signal[j]=d<0?100+60*Math.sin(x)*Math.cos(y):90+45*Math.sin(x*.6)
 }
 return {W,H,L,dz,s,ht,quality,signal,cx,cy,R}
}
function measure(im){
 const p=propose(im),d=im.domeInfo
 assert.equal(p.length,30)
 assert(validPoly(p))
 assert.equal(d.method,'valley')
 assert.equal(d.interpolated.length,30)
 assert(d.coverage>0&&d.coverage<=1)
 assert(d.minRadius>0&&d.maxRadius>d.minRadius)
 assert.deepEqual(JSON.parse(JSON.stringify(d)),d)
 return {d,p}
}
// Golden measurements were computed from the 0.9 selection routine. Test
// the same surface in both versions, independent of fluorescence extraction.
test('the 0.9 common-radius fit is restored across scales',()=>{
 for(const [config,expected] of [[{radius:16},15.03681049],[{radius:47},40.03883441],[{radius:24,s:.2},21.26316638]]){
  const {d}=measure(specimen(config))
  assert(Math.abs(d.radius-expected)<1e-5)
  assert.equal(d.coverage,1)
 }
})
test('tilted asymmetric surfaces use the original radial cap',()=>{
 const im=specimen({ellipse:true,tilt:.1,noise:1.2})
 const {d,p}=measure(im)
 const radii=p.map(([x,y])=>Math.hypot(x-d.cx,y-d.cy)*im.s)
 assert(Math.abs(d.radius-22.38637057)<1e-5)
 assert(Math.abs(Math.max(...radii)-22*1.03)<1e-5)
})
test('orange review indicators across the seam leave the 0.9 outline intact',()=>{
 const {d}=measure(specimen({gap:.39}))
 assert.equal(d.largestGapDeg,42)
 assert(d.interpolated[0]&&d.interpolated[29]&&d.interpolated[1])
 assert(!d.interpolated[15])
 assert(Math.abs(d.radius-26.75371228)<1e-5)
})
test('the original selection handles an interior gap',()=>{
 const {d}=measure(specimen({hole:.25}))
 assert(Math.abs(d.radius-26.40527657)<1e-5)
})
test('at fixed heights, texture does not move the outline or mutate inputs',()=>{
 const im=specimen(),signal=im.signal.slice(),ht=im.ht.slice()
 const {d,p}=measure(im)
 assert.equal(d.textureUsed,false)
 assert.deepEqual(im.signal,signal)
 assert.deepEqual(im.ht,ht)
 assert.deepEqual(measure({...im,signal:undefined}).p,p)
 assert.deepEqual(propose(im),p)
 im.ht.fill(8)
 propose(im)
 assert.equal(im.domeInfo.method,'fallback')
 assert.equal(im.domeInfo.coverage,0)
 assert(im.domeInfo.warning)
})
