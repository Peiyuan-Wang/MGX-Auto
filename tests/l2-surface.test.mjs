import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
const cv=createRequire(import.meta.url)('../vendor/opencv.js')
await new Promise(ok=>cv.then(()=>ok()))
const src=['engine','poly','volume','l2-surface']
 .map(f=>readFileSync(new URL('../'+f+'.js',import.meta.url),'utf8')).join('\n')
const {estimateL2,projectL2}=Function('cv',src+'\nreturn {estimateL2,projectL2}')(cv)

// Independent ground truth. All wall locations are defined in physical units,
// with an oblique plane, varying first-layer thickness and a brighter L3.
function phantom({s=.25,dz=.4,slope=0,wave=1.4,gap=6,hole=false,missing=false,noise=false,texture=true,seed=10}={}){
 const W=Math.round(46/s),H=W,L=Math.ceil(28/dz),N=W*H
 const planes=Array.from({length:L},()=>new Uint16Array(N))
 const ht=new Float32Array(N),quality=new Float32Array(N).fill(1),signal=new Uint8Array(N)
 const labels=new Int32Array(N),target=new Float32Array(N)
 const a=9/s,b=W-a,poly=[[a,a],[b,a],[b,b],[a,b]],n=Math.sqrt(1+slope*slope)
 const random=()=>((seed=(seed*16807)%2147483647)/2147483647)
 const top=(x,y)=>4+slope*x
 const interval=(x,y)=>6.4+wave*(.85*Math.sin(x*.22)+.15*Math.cos(y*.30))
 const peak=(x,sigma)=>Math.exp(-.5*(x/sigma)**2)
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const j=y*W+x,X=(x-W*.5)*s,Y=(y-H*.5)*s
  const h=top(X,Y),z=h+interval(X,Y)*n
  ht[j]=h/dz;target[j]=z/dz
  const l1=texture&&(x%24<2||y%24<2),l2=texture&&((x+7)%21<2||(y+8)%23<2)
  signal[j]=l1?225:55
  if(!(x%2||y%2))labels[j]=1+Math.floor(x/24)+20*Math.floor(y/24)
  const gain=.12+.88*x/W
  for(let k=0;k<L;k++){
   const d=(k*dz-h)/n,v=(k*dz-z)/n
   const absent=hole&&Math.hypot(X,Y)<8
   const first=520*peak(d,.42)+(l1&&d>=0&&v<0?270:0)
   const second=370*peak(v,.40)+1700*peak(v-gap,.40)+(l2&&v>=0&&v<gap?360:0)
   const photons=missing||absent?0:first+second+12
   planes[k][j]=noise?Math.round(random()*500):Math.round(photons*gain)
  }
 }
 const im={W,H,L,s,dz,ht,signal,quality,reverse:false,offset:0,th:4}
 return {im,stack:{W,H,L,sx:s,dz,planes},poly,labels,target,mid:(H>>1)*W+(W>>1)}
}
function fit(p,settings){
 const model=estimateL2(p.stack,p.im,p.poly,()=>{},p.labels)
 const r=projectL2(p.stack,p.im,model,settings)
 return {...r,model}
}
function evaluate(p,r){
 const errors=[],d=[]
 for(let j=0;j<p.target.length;j++)if(r.model.mask[j]&&r.quality[j]){
  errors.push(Math.abs(r.ht[j]-p.target[j])*p.im.dz)
  d.push((r.ht[j]-p.im.ht[j])*p.im.dz)
 }
 errors.sort((a,b)=>a-b)
 return {mean:errors.reduce((a,b)=>a+b,0)/errors.length,p95:errors[Math.floor(.95*errors.length)],range:Math.max(...d)-Math.min(...d)}
}
test('L2 follows varying interface thickness even when L3 is brightest',()=>{
 const p=phantom(),r=fit(p),e=evaluate(p,r)
 assert.ok(r.info.coverage>.95,JSON.stringify(r.info))
 assert.ok(e.mean<.35&&e.p95<.70&&e.range>1.8,JSON.stringify(e))
 assert.equal(r.offset,0)
 assert.equal(r.info.depth,2.6)
 assert.equal(r.info.thickness,1.4)
})
test('oblique interfaces land on their own XY and use their own normals',()=>{
 const p=phantom({slope:.18,wave:0,s:.2,dz:.33}),r=fit(p),e=evaluate(p,r)
 assert.ok(r.info.coverage>.94,JSON.stringify(r.info))
 assert.ok(e.mean<.16&&e.p95<.36,JSON.stringify(e))
 assert.ok(Math.abs(r.info.medianDepth-6.4)<.15)
})
test('reversing acquisition order and orientation together gives identical output',()=>{
 const p=phantom(),a=fit(p)
 const ref=p.stack.planes.map(v=>v.slice())
 const b=fit({...p,im:{...p.im,reverse:true},stack:{...p.stack,planes:p.stack.planes.slice().reverse()}})
 for(const key of ['ht','proj','confidence','signal'])assert.deepEqual(a[key],b[key])
 assert.deepEqual(p.stack.planes,ref)
})
test('absence of an interface never defaults to a fixed-depth sheet',()=>{
 const p=phantom({missing:true}),r=fit(p)
 assert.equal(r.info.coverage,0)
 assert.equal(r.info.medianDepth,null)
 assert.ok(r.ht.every(h=>h===p.im.L))
 assert.ok(!r.signal.some(Boolean)&&!r.proj.some(Boolean)&&!r.confidence.some(Boolean))
})
test('a local dark hole is neither bridged nor painted, even by manual edits',()=>{
 const p=phantom({hole:true}),r=fit(p,{patches:[{x:p.im.W/2,y:p.im.H/2,delta:2,radius:12}]})
 assert.ok(r.info.coverage>.6&&r.info.coverage<.97,JSON.stringify(r.info))
 for(const key of ['quality','signal','proj','confidence'])assert.equal(r[key][p.mid],0)
 assert.equal(r.ht[p.mid],p.im.L)
})
test('patches adjust only requested Z locations and a discarded preview restores exact data',()=>{
 const p=phantom({wave:0}),a=fit(p),{model}=a,{W,H,dz}=p.im
 const settings={patches:[{x:W/2,y:H/2,radius:5,delta:.5}]}
 const b=projectL2(p.stack,p.im,model,settings)
 assert.ok(Math.abs((b.ht[p.mid]-a.ht[p.mid])*dz-.5)<.001)
 assert.equal(b.ht[p.mid-30],a.ht[p.mid-30])
 assert.deepEqual(projectL2(p.stack,p.im,model).ht,a.ht)
 assert.equal(b.info.patches,1)
})
test('narrow sampling respects a measured deeper boundary when the requested band overlaps L3',()=>{
 const p=phantom({wave:0,texture:false,gap:4}),r=fit(p,{depth:3.8,thickness:2.4})
 assert.ok(r.info.coverage>.9,JSON.stringify(r.info))
 assert.ok(r.info.reliable<.1)
 assert.ok(r.proj[p.mid]<100,'L3 signal leaked into the interior band')
})
test('independent random noise cannot constitute a supported interface',()=>{
 for(const [seed,dz,slope] of [[10,.4,0],[11,.22,.11],[735,.5,.11],[1,.33,.11],[2444,.6,0],[31041,.8,.11],[108,1,0],[1919,1.5,.11],[12,2,0]]){
  const p=phantom({noise:true,s:.3,dz,slope,seed})
  const a=p.im.W/2-20,b=p.im.W/2+20
  if(seed!==10)p.poly=[[a,a],[b,a],[b,b],[a,b]]
  const r=fit(p)
  assert.equal(r.info.coverage,0,'noise seed '+seed+', Z step '+dz)
  assert.ok(!r.signal.some(Boolean))
 }
})
test('locally coherent thin regions do not jump to L3 on strongly asymmetric specimens',()=>{
 const p=phantom({wave:2.5}),r=fit(p),e=evaluate(p,r)
 assert.ok(r.info.coverage>.95,JSON.stringify(r.info))
 assert.ok(e.mean<.35&&e.p95<.7&&e.range>3.8,JSON.stringify(e))
})
test('the final projection is the normal integral of the original data',()=>{
 const p=phantom({wave:0,texture:false})
 const model=estimateL2(p.stack,p.im,p.poly)
 const {W,H,L,s,dz}=p.im
 // Replace test intensities with a known linear spatial ramp after fitting.
 // Any incorrect normal, intensity fabrication or use of cached photons
 // changes the independently predicted physical value.
 for(let k=0;k<L;k++)for(let j=0;j<W*H;j++)p.stack.planes[k][j]=10*k+2*(j%W)+(j/W|0)
 const options={depth:2.1,thickness:1.1,patches:[{x:W/2-8,y:H/2,radius:5,delta:1.4}]}
 const r=projectL2(p.stack,p.im,model,options)
 const j=p.mid
 const dx=(r.ht[j+1]-r.ht[j-1])*dz/(2*s),dy=(r.ht[j+W]-r.ht[j-W])*dz/(2*s)
 const dt=options.depth/Math.sqrt(1+dx*dx+dy*dy)
 const expected=10*(r.ht[j]+dt/dz)+2*(W/2-dx*dt/s)+(H/2-dy*dt/s)
 assert.ok(Math.abs(dx)>.1)
 assert.ok(Math.abs(expected-r.proj[j])<.001)
})
test('low confidence and unsupported samples are distinct, and blank projection rays stay dark',()=>{
 const p=phantom({wave:0,texture:false})
 const model=estimateL2(p.stack,p.im,p.poly)
 for(const plane of p.stack.planes)plane.fill(0)
 const r=projectL2(p.stack,p.im,model)
 assert.ok(r.quality[p.mid]>0)
 assert.ok(!r.signal.some(Boolean)&&!r.proj.some(Boolean))
 const clipped=projectL2(p.stack,p.im,model,{depth:5,thickness:3})
 assert.ok(clipped.quality[p.mid]>0&&clipped.confidence[p.mid]>0&&clipped.confidence[p.mid]<128)
})
