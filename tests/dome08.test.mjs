import assert from 'node:assert/strict'
import test from 'node:test'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
const cv=createRequire(import.meta.url)('../vendor/opencv.js')
await new Promise(ok=>cv.then(()=>ok()))
const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8')
const code=['engine.js','poly.js','volume.js','seg.js','dome.js'].map(read).join('\n')
const {projectVol,projectSurface,propose,validPoly,legacyPropose,detectSpikes,repairSpikes}=Function('cv',code+
 '\nreturn {projectVol,projectSurface,propose,validPoly,legacyPropose,detectSpikes,repairSpikes}')(cv)

function fixture(){
 const W=384,H=384,s=.3,L=80,dz=.5,ht=new Float32Array(W*H)
 const cx=209,cy=173
 // A displaced peak, first valley at 32 µm, then another at 47 µm.
 for(let j=0;j<ht.length;j++){
  const x=j%W,y=Math.floor(j/W),r=Math.hypot(x-cx,y-cy)*s
  const z=r<=32?6+12*(r/32)**2:r<=40?18-(r-32)*.75:r<=47?12+(r-40):19-Math.min(10,(r-47)*.75)
  ht[j]=(z+.14*Math.cos(x*.6)*Math.sin(y*.6))/dz
 }
 return {W,H,s,L,dz,ht,cx,cy,quality:new Float32Array(W*H).fill(1)}
}
test('the initial SAM stops at the first valley around an off-centre apex',()=>{
 const im=fixture(),poly=propose(im),d=im.domeInfo
 assert.ok(validPoly(poly)&&poly.length>=30)
 assert.equal(d.method,'valley')
 assert.ok(d.coverage>.95)
 assert.ok(Math.hypot(d.peakX-im.cx,d.peakY-im.cy)*im.s<1)
 const r=poly.map(([x,y])=>Math.hypot(x-im.cx,y-im.cy)*im.s)
 assert.ok(Math.min(...r)>30&&Math.max(...r)<34)
 assert.ok(Math.max(...r)-Math.min(...r)<2)
})
test('manual radius overrides height analysis, flat data uses the original fallback',()=>{
 const im=fixture(),p=propose(im,{radius:18})
 assert.equal(im.domeInfo.method,'manual-radius')
 assert.ok(p.every(([x,y])=>Math.abs(Math.hypot(x-192,y-192)*im.s-18)<.001))
 im.ht.fill(10)
 assert.deepEqual(propose(im),legacyPropose(im))
 assert.equal(im.domeInfo.method,'fallback')
 assert.equal(im.domeInfo.coverage,0)
})
test('a slope and a broad cap survive, a small dimmer spike is repairable without touching its surroundings',()=>{
 const W=192,H=192,s=.2,dz=.5,L=50,n=W*H,top=new Float32Array(n),flags=new Uint8Array(n)
 const layer=Array.from({length:L},()=>new Uint8Array(n).fill(150))
 for(let j=0;j<n;j++){
  const x=j%W-96,y=Math.floor(j/W)-96
  top[j]=Math.round(14+.08*x+.045*y+.0008*(x*x+y*y))
 }
 detectSpikes(W,H,L,s,dz,top,flags,layer,50)
 assert.ok(!flags.some(Boolean))
 const center=96*W+96
 for(let j=0;j<n;j++)if(Math.hypot(j%W-96,Math.floor(j/W)-96)*s<1.1)top[j]-=3
 const before=top.slice()
 detectSpikes(W,H,L,s,dz,top,flags,layer,50)
 assert.ok(flags[center])
 assert.ok(flags.reduce((a,b)=>a+b,0)*s*s<40)
 repairSpikes(W,H,L,s,dz,top,flags,null)
 assert.ok((top[center]-before[center])*dz>1.1)
 assert.ok(top.every((v,j)=>flags[j]?v>=before[j]:v===before[j]))
})
function stack(){
 const W=160,H=160,L=32,sx=.2,dz=.5
 const planes=Array.from({length:L},()=>new Uint8Array(W*H))
 for(let j=0;j<W*H;j++){
  const x=j%W,y=Math.floor(j/W)
  for(let z=10;z<18;z++)planes[z][j]=x%13<4||y%13<4?200:80
  if(Math.hypot(x-80,y-80)*sx<1.4)planes[4][j]=255
 }
 return {W,H,L,sx,dz,planes}
}
test('automatic, manual and per-spot correction are reversible and read the original ordered stack',()=>{
 const st=stack(),opts={radius:11},before=st.planes.map(p=>p.slice())
 const on=projectVol(st,opts),off=projectVol(st,{...opts,denoise:false})
 const center=80*st.W+80
 assert.ok(on.removed[center]&&!off.removed[center])
 assert.ok(on.ht[center]>off.ht[center])
 assert.deepEqual(on.signal,off.evidence.alternative)
 const {x,y}=on.evidence.local
 const local=projectVol(st,{...opts,localNoise:{x,y}})
 assert.deepEqual(local.signal,off.signal)
 assert.ok(local.evidence.local.active)
 const manual=projectVol(st,{...opts,denoise:false,erase:on.removed})
 assert.deepEqual(manual.signal,on.signal)
 const flip=projectVol({...st,planes:st.planes.slice().reverse()},{...opts,order:'bottom'})
 assert.ok(flip.reverse)
 assert.deepEqual(flip.signal,on.signal)
 assert.deepEqual(st.planes,before)
})
test('Project Signal still samples 2 to 4 µm inward from the exported surface',()=>{
 const W=128,H=128,s=.3,L=40,dz=.5,N=W*H,z=12
 const layers=Array.from({length:L},(_,i)=>new Uint8Array(N).fill(i))
 const top=new Float32Array(N).fill(z)
 const {proj,offset}=projectSurface(layers,W,H,L,s,dz,top,2)
 // Flat plane, 0.9 µm mesh offset. Reproduce the MGX endpoint convention.
 const steps=11
 let sum=0
 for(let i=0;i<=steps;i++)sum+=Math.round(z+(4-2*i/steps-offset)/dz)
 assert.ok(Math.abs(proj[64*W+64]-sum/steps)<1e-4)
})
