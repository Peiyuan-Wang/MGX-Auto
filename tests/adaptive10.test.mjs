import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
const cv=createRequire(import.meta.url)('../vendor/opencv.js')
await new Promise(resolve=>cv.then(()=>resolve()))
const src=['engine','poly','volume','seg','dome'].map(f=>readFileSync(new URL('../'+f+'.js',import.meta.url),'utf8')).join('\n')
const {localSurfaceReference,localSurfaceThresholds,surfaceDepth,projectVol,projectSurface}=
 Function('cv',src+'\nreturn {localSurfaceReference,localSurfaceThresholds,surfaceDepth,projectVol,projectSurface}')(cv)

function specimen(){
 const W=244,H=188,L=42,sx=.25,sy=.25,dz=.55
 const planes=Array.from({length:L},()=>new Uint16Array(W*H))
 let seed=43
 const noise=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32-.5)
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const j=y*W+x
  // The left half has much lower signal but clear wall peaks relative to
  // its own background. A bright patch elsewhere must not erase them.
  const gain=x<120?1:11
  const z=8+Math.round(Math.hypot(x-120,y-90)/24)
  for(let k=0;k<L;k++){
   const wall=x%20<3||y%20<3
   const offset=k-z
   const f=offset<0||offset>=17?0:offset<2?100:wall?960:435
   planes[k][j]=Math.round(185+noise()*52+gain*f)
  }
 }
 return {W,H,L,sx,sy,dz,planes}
}
test('local SNR preserves a weak dome flank and raw normal projection despite a saturated region',()=>{
 const stack=specimen(),raw=stack.planes.map(a=>a.slice())
 const before=projectVol(stack,{preview:true,order:'top'})
 const j=stack.W*87+60
 assert(before.ht[j]>8&&before.ht[j]<14)
 assert(before.signal[j]>before.signal[j+9]+40)
 assert(before.surfaceInfo.p90>4*before.surfaceInfo.p10)
 assert(before.surfaceInfo.coverage>.95)
 assert.deepEqual([before.W,before.H,before.s,before.dz,before.L],[244,188,.25,.55,42])
 assert.deepEqual(stack.planes,raw)
 for(const a of stack.planes.slice(4,33))for(let y=40;y<144;y++)a.fill(65535,y*stack.W+173,y*stack.W+226)
 const after=projectVol(stack,{preview:true,order:'top'})
 assert.equal(before.ht[j],after.ht[j])
 assert.equal(before.proj[j],after.proj[j])
 assert.equal(before.signal[j],after.signal[j])
})
test('silence and stationary background noise do not imply a surface',()=>{
 const stack=specimen()
 for(const a of stack.planes)for(let y=0;y<stack.H;y++)a.fill(0,y*stack.W+140,(y+1)*stack.W)
 const im=projectVol(stack,{preview:true,order:'top'})
 assert.equal(im.quality[95*stack.W+205],0)
 assert.equal(im.proj[95*stack.W+205],0)
 for(const a of stack.planes)a.fill(0)
 assert.throws(()=>projectVol(stack),/无法检测膜信号/)
 let seed=123
 for(const a of stack.planes)for(let j=0;j<a.length;j++){
  seed=(Math.imul(seed,22695477)+1)>>>0
  a[j]=80+(seed>>>24)
 }
 const ref=localSurfaceReference(stack.planes,stack.W,stack.H,stack.sx)
 assert(ref.support.every(q=>q<.4))
})
test('Z continuity rejects isolated weak spikes, recovers a supported weak patch and keeps a gap without photons',()=>{
 const W=122,H=118,L=35,N=W*H,s=.25,dz=.5
 const level=new Float32Array(N).fill(80),floor=new Float32Array(N).fill(40)
 const support=new Float32Array(N).fill(1)
 const layer=Array.from({length:L},(_,k)=>new Uint16Array(N).fill(k>=12&&k<=19?155:8))
 const info={restored:0,rejected:0}
 for(let y=50;y<=56;y++)for(let x=31;x<=37;x++){
  const j=y*W+x
  for(let k=12;k<=19;k++){
   layer[k][j]=55
   layer[k][j+40]=8
  }
  layer[4][j+20]=103
 }
 const top=surfaceDepth(layer,W,H,s,dz,{level,floor,support,info})
 const center=53*W+34
 assert.equal(top[center],12)
 assert.equal(top[center+20],12)
 assert.equal(top[center+40],L)
 assert(info.restored>20&&info.rejected>=40)
})
test('missing depth sentinels do not drag valid neighbours into the stack',()=>{
 const W=124,H=132,L=55,N=W*H,s=.24,dz=.5,top=new Float32Array(N).fill(14)
 const raw=Array.from({length:L},(_,k)=>new Uint8Array(N).fill(k))
 for(let y=0;y<H;y++)top.fill(L,y*W+66,(y+1)*W)
 const {ht,quality,proj}=projectSurface(raw,W,H,L,s,dz,top,5)
 const j=66*W+64
 assert(Math.abs(ht[j]-14)<.002)
 assert(Math.abs(quality[j]-1)<.001)
 assert.equal(proj[j],proj[j-23])
 assert.equal(quality[j+10],0)
})
test('manual scale changes the background-relative threshold without changing automatic orientation or a prior preview',()=>{
 const stack=specimen(),cache={}
 const run=(scale,order='auto')=>projectVol(stack,{thresholdScale:scale,preview:true,previewCache:cache,order})
 const low=run(.50),base=cache.fieldBase,initial=low.ht.slice()
 const high=run(1.75)
 assert.equal(base,cache.fieldBase)
 assert.deepEqual(low.orientation,high.orientation)
 assert(low.surfaceInfo.p50<high.surfaceInfo.p50)
 assert.notDeepEqual(low.ht,high.ht)
 assert.deepEqual(low.ht,initial)
 const map=localSurfaceThresholds(base,1)
 const i=stack.W*50+62
 assert.equal(map.level[i],base.reference[i])
 assert(Math.abs(localSurfaceThresholds(base,.5).level[i]-(base.bg[i]+base.reference[i])*.5)<.001)
 for(const order of ['bottom','top','auto']){
  const fresh=projectVol(stack,{preview:true,order,thresholdScale:.85})
  const again=run(.85,order)
  assert.deepEqual(again.ht,fresh.ht)
  assert.deepEqual(again.signal,fresh.signal)
  assert.deepEqual(again.orientation,fresh.orientation)
 }
 const final=projectVol(stack,{thresholdScale:.5})
 assert.deepEqual(final.ht,low.ht)
 assert.deepEqual(final.signal,low.signal)
 assert.deepEqual(final.surfaceInfo,low.surfaceInfo)
 const other={...stack,planes:stack.planes.slice().reverse()}
 projectVol(other,{preview:true,previewCache:cache})
 assert.notEqual(cache.fieldBase,base)
 for(const bad of [.49,1.81,NaN,Infinity,'0.8'])assert.throws(()=>localSurfaceThresholds(base,bad),/阈值/)
})
