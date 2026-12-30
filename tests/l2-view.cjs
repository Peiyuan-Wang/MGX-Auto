// UI geometry and race checks with synthetic stacks only. Extraction has
// separate tests with real volumes. No part of this fixture ships in the app.
const {chromium}=require('playwright')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url')
const out='checks/v15/view/'
fs.mkdirSync(out,{recursive:true})
;(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu','--disable-background-networking']})
 let p
 try{
  p=await browser.newPage({viewport:{width:1400,height:940},offline:true})
  p.setDefaultTimeout(7000)
  const errors=[]
  p.on('pageerror',e=>{console.error(e);errors.push(e.message)})
  p.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
  await p.goto(pathToFileURL(path.resolve(process.argv[2]||'dist/MGX-Auto-0.15.1.html')).href)
  const shot=name=>p.screenshot({path:out+name+'.png'})
  const click=id=>p.click('#'+id)
  const ready=()=>p.waitForFunction(()=>$('heightProfile').dataset.ready==='true')
  const stats=id=>p.evaluate(async id=>{
   await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
   const c=$(id),a=c.getContext('2d').getImageData(0,0,c.width,c.height).data
   let l1=0,l2=0,low=0,visible=0,signature=0
   for(let i=0;i<a.length;i+=4){
    const [r,g,b]=[a[i],a[i+1],a[i+2]]
    if(a[i+3])visible++
    if(g>225&&r<90&&b>175)l1++
    if(r<143&&b>235&&g>152&&g<211)l2++
    if(r>110&&r>g+30&&g>b+36)low++
    signature=(signature*31+r+g*17+b*521)|0
   }
   return {visible,l1,l2,low,signature}
  },id)
  if(process.argv[3]){
   p.on('dialog',d=>d.accept())
   p.setDefaultTimeout(120000)
   const wait=fn=>p.waitForFunction(fn,null,{timeout:120000})
   await click('singleMode');await p.setInputFiles('#f0',process.argv[3]);await click('run')
   await wait(()=>!job&&(frames.length||$('err').textContent))
   assert.equal(await p.textContent('#err'),'')
   const signature=()=>p.evaluate(()=>[frames[0].poly,frames[0].signal.reduce((v,b,i)=>v+b*(i%31),0),frames[0].ht.reduce((v,b,i)=>v+b*(i%53),0)])
   const l1=await signature()
   await click('layerTwo')
   await wait(()=>!job)
   assert(await p.evaluate(()=>layerUI.isInner()),await p.textContent('#message'))
   const l2=await signature()
   const tag='actual-'+path.extname(process.argv[3]).slice(1)
   await click('profileBtn');await ready()
   const profile=await stats('heightProfile')
   const target=await p.evaluate(()=>{
    const f=frames[0],b=boundsOf(f.poly),[x,y]=profileOrigin
    const span=Math.max(b.x1-x,x-b.x0,b.y1-y,y-b.y0)*1.27
    for(let n=0;n<500;n++){
     const j=426+(n%2?1:-1)*Math.ceil(n/2)
     const X=x+((j+.5)/852*2-1)*span
     const z=f.ht[Math.round(y)*f.W+Math.round(X)]
     if(z<f.L-4)return [(91+j+.5)/1000,(66+339*(z+.5+1.1/f.dz)/f.L)/510]
    }
    return null
   })
   assert(target&&profile.l1>100&&profile.l2+profile.low>100)
   const box=await p.locator('#heightProfile').boundingBox()
   await p.mouse.click(box.x+box.width*target[0],box.y+box.height*target[1])
   assert(await p.isEnabled('#sectionApply'),await p.textContent('#profileNote'))
   await shot(tag+'-section')
   await click('sectionApply');await wait(()=>!job)
   assert.equal(await p.evaluate(()=>frames[0].l2Settings.patches.length),1,await p.textContent('#profileNote'))
   await ready()
   const corrected=await signature()
   assert.notDeepEqual(corrected,l2)
   await click('closeProfile')
   await click('view3D');await p.waitForSelector('#surface3D[open]')
   const model=await stats('sam3DCanvas')
   assert(model.visible>10000)
   await shot(tag+'-3d')
   await p.selectOption('#layer3D','L2')
   assert.notEqual((await stats('sam3DCanvas')).signature,model.signature)
   await shot(tag+'-3d-l2')
   await click('close3D')
   await click('layerOne');await wait(()=>!job)
   assert.deepEqual(await signature(),l1)
   await click('profileBtn');await ready()
   assert(await p.isHidden('#sectionEdit'))
   await click('closeProfile')
   // A denoising undo can restore the old setting before the old image.
   // A matching pending key alone must not attach the two geometries.
   await click('denoise');await click('project');await wait(()=>!job)
   await click('undo');await wait(()=>!job)
   assert(await p.evaluate(()=>!frames[0].layers&&frames[0].applied!==noiseKey(frames[0])))
   await click('layerTwo');await wait(()=>!job)
   assert.deepEqual(await p.evaluate(()=>[frames[0].layers.L1.poly,frames[0].layers.L1.signal.reduce((v,b,i)=>v+b*(i%31),0),frames[0].layers.L1.ht.reduce((v,b,i)=>v+b*(i%53),0)]),l1)
   assert.deepEqual(await signature(),corrected)
   assert.deepEqual(errors,[])
   console.log('PASS: actual raw Z section, local L2 correction, dual 3D and layer switching',tag,{profile,model})
   return
  }
  await p.evaluate(()=>{
   const W=320,H=270,L=110,s=.28,dz=.4
   const field=id=>{
    const ht=Float32Array.from({length:W*H},(_,j)=>{
     const x=j%W-W/2,y=(j/W|0)-H/2
     if(id===2&&x< -70&&x> -87)return L
     return 20+(id===1?0:16+Math.sin(x*.08)*2)+.003*(x*x+y*y)
    })
    const signal=Uint8Array.from(ht,(_,j)=>Math.round(102+58*Math.sin((j%W)/(id+3))+40*Math.cos((j/W|0)/(id+5))))
    const poly=Array.from({length:28},(_,k)=>[W/2+102*Math.cos(Math.PI*k/14),H/2+93*Math.sin(Math.PI*k/14)])
    return {ht,signal,poly,offset:id===1?.9:0,...(id===2?{confidence:Uint8Array.from(ht,(_,j)=>j%W<120?30:212)}:{})}
   }
   const L1=field(1),L2=field(2)
   const f={i:0,W,H,L,s,dz,layer:'L2',layers:{L1,L2},...L2,proposal:L2.poly,paint:[],localNoise:null,denoise:true,order:'auto',appliedOrder:'auto',z:1}
   f.applied=noiseKey(f)
   frames=[f];phase='sam';active=0
   files[0]=new File([],'synthetic.tif')
   imageLayer(f)
   window.audit={requests:[],applied:[]}
   const api=typeof layerUI!=='undefined'?layerUI:(window.layerUI={})
   api.section=async(i,points)=>{
    audit.requests.push([i,points[0]])
    const width=points.length,gray=Uint8Array.from({length:L*width},(_,j)=>Math.floor(160*(j%width)/width))
    await new Promise(r=>setTimeout(r,160))
    return {width,height:L,gray}
   }
   api.correct=async(i,patch)=>{
    audit.applied.push([i,patch])
    L2.ht[Math.round(patch.y)*W+Math.round(patch.x)]+=patch.delta/dz
   }
  })
  const width=await p.evaluate(()=>frames[0].W)
  const state=()=>p.evaluate(()=>[frames[0].poly,frames[0].layers.L1.ht.reduce((v,h)=>v+h,0)])
  const before=await state()
  await p.evaluate(()=>openProfile(false));await ready()
  assert(await p.isVisible('#sectionEdit'))
  const profile=await stats('heightProfile')
  assert(profile.l1>100&&profile.l2>100&&profile.low>30)
  await click('sectionLines')
  const raw=await stats('heightProfile')
  assert(raw.l1===0&&raw.l2===0&&raw.low===0)
  await click('sectionLines')
  const pick=async(z,x=.5)=>{
   const box=await p.locator('#heightProfile').boundingBox()
   await p.mouse.click(box.x+box.width*(91+852*x)/1000,box.y+box.height*(66+339*(z/.4+.5)/110)/510)
  }
  await pick(6.9)
  assert(await p.isDisabled('#sectionApply'))
  await pick(34)
  assert(await p.isDisabled('#sectionApply'))
  await pick(15.6)
  assert(await p.isEnabled('#sectionApply'))
  assert.equal(await p.evaluate(()=>audit.applied.length),0)
  await click('sectionClear')
  assert(await p.isDisabled('#sectionApply'))
  await pick(15.6)
  await shot('section')
  await click('sectionApply');await ready()
  const applied=await p.evaluate(()=>audit.applied)
  assert.equal(applied.length,1)
  const [i,{x,y,radius,delta}]=applied[0]
  assert.equal(i,0);assert.equal(radius,6)
  assert(Math.abs(x-width/2)<.5&&Math.abs(y-135)<.1&&Math.abs(delta-1.2)<.15)
  assert.deepEqual(await state(),before)
  const angle=a=>p.locator('#slopeAngle').evaluate((e,a)=>{e.value=a;e.dispatchEvent(new Event('input'))},a)
  await angle(25);await p.waitForFunction(()=>audit.requests.length===3)
  await angle(35);await angle(60);await angle(90);await ready()
  const requests=await p.evaluate(()=>audit.requests)
  assert.equal(requests.length,4)
  assert(Math.abs(requests.at(-1)[1][0]-width/2)<.1)
  const mapBox=await p.locator('#sectionMap').boundingBox()
  await p.mouse.click(mapBox.x+mapBox.width*.72,mapBox.y+mapBox.height*.72)
  await ready()
  assert(Math.abs(Number(await p.inputValue('#slopeAngle'))-45)<=1)
  await p.selectOption('#sectionMode','boundary')
  assert(await p.isHidden('#sectionEdit'))
  await click('closeProfile')
  await p.evaluate(()=>{Object.assign(frames[0],frames[0].layers.L1,{layer:'L1'});return openProfile(false)})
  await ready()
  assert(await p.isHidden('#sectionEdit'))
  await pick(15.6)
  assert.equal(await p.evaluate(()=>audit.applied.length),1)
  await click('closeProfile')
  await p.evaluate(()=>{Object.assign(frames[0],frames[0].layers.L2,{layer:'L2'});return openSurface3D()})
  await p.waitForSelector('#surface3D[open]')
  const model=()=>stats('sam3DCanvas')
  const initial=await model()
  console.log({profile,initial})
  assert(initial.visible>20000&&initial.l1>100&&initial.l2>40&&initial.low>50)
  await shot('cutaway')
  await click('low3D')
  assert.notEqual((await model()).signature,initial.signature)
  await p.selectOption('#layer3D','L1')
  const l1=await model()
  assert(l1.l1>100&&l1.l2===0)
  await p.selectOption('#layer3D','L2')
  const l2=await model()
  assert(l2.l2>100&&l2.l1===0)
  assert.notEqual(l2.signature,l1.signature)
  await p.selectOption('#layer3D','both')
  await click('side3D');await model();await shot('side')
  await click('top3D')
  const top=await model()
  await p.locator('#cut3D').evaluate(e=>{e.value=12;e.dispatchEvent(new Event('input'))})
  await p.waitForTimeout(200)
  assert.notEqual((await model()).signature,top.signature)
  await p.setViewportSize({width:390,height:844});await model()
  await shot('narrow')
  assert(await p.evaluate(()=>$('surface3D').scrollWidth<=$('surface3D').clientWidth+1))
  await click('close3D')
  await p.evaluate(()=>openProfile(false));await ready()
  assert(await p.evaluate(()=>$('surfaceCheck').scrollWidth<=$('surfaceCheck').clientWidth+1))
  await shot('narrow-section')
  await click('closeProfile')
  assert.deepEqual(await state(),before)
  assert.deepEqual(errors,[])
  console.log('PASS: dual raw section, overlay, stale reads, local correction, shared-coordinate cutaway, layer switching, low-confidence mask and mobile layout')
 }catch(e){try{await p.screenshot({path:out+'error.png'})}catch{}throw e}
 finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
