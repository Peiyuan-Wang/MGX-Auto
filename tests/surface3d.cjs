// Run with Playwright after build.py. An optional local CZI/TIFF can replace
// the synthetic dome. No credentials or network requests are used.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url')
const path=require('node:path')
const fs=require('node:fs')
;(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu','--disable-background-networking']})
 try{
  fs.mkdirSync('checks',{recursive:true})
  const p=await browser.newPage({viewport:{width:1400,height:940},offline:true})
  const errors=[]
  p.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
  p.on('pageerror',e=>errors.push(e.message))
  await p.goto(pathToFileURL(path.resolve('dist/MGX-Auto-0.15.1.html')).href)
  if(process.argv[2]){
   await p.click('#singleMode');await p.setInputFiles('#f0',process.argv[2]);await p.click('#run')
   await p.waitForFunction(()=>!job&&(frames.length||$('err').textContent),null,{timeout:60000})
   assert.equal(await p.textContent('#err'),'')
  }else await p.evaluate(()=>{
   const W=315,H=263,L=105,s=.34,dz=.45
   const ht=Float32Array.from({length:W*H},(_,j)=>12+Math.hypot(j%W-156,(j/W|0)-133)**2/230)
   const signal=Uint8Array.from(ht,(_,j)=>Math.round(96+60*Math.sin((j%W)/5)+60*Math.cos((j/W|0)/5)))
   const poly=Array.from({length:28},(_,k)=>[156+95*Math.cos(Math.PI*k/14),133+87*Math.sin(Math.PI*k/14)])
   frames=[{i:0,W,H,L,s,dz,ht,signal,poly,proposal:poly,paint:[],localNoise:null,denoise:true,order:'auto',appliedOrder:'auto',z:1}]
   files[0]=new File([],'dome.tif');frames[0].applied=noiseKey(frames[0])
   mount();showStage('sam')
  })
  const poly=await p.evaluate(()=>frames[0].poly)
  const shot=name=>p.screenshot({path:'checks/surface3D-'+name+'.png'})
  const state=()=>p.evaluate(async()=>{
   await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
   const c=$('sam3DCanvas'),a=c.getContext('2d').getImageData(0,0,c.width,c.height).data
   let visible=0,ring=0,sig=0
   for(let i=0;i<a.length;i+=4){
    if(a[i+3])visible++
    if(a[i+1]>225&&a[i]<90&&a[i+2]>150)ring++
    sig=(sig*31+a[i]+a[i+1]*255)|0
   }
   return {ring,sig,visible}
  })
  await p.click('#view3D')
  await p.waitForSelector('#surface3D[open]')
  const initial=await state()
  assert(initial.visible>10000&&initial.ring>100)
  await shot('initial')
  const box=await p.locator('#sam3DCanvas').boundingBox()
  await p.mouse.move(box.x+box.width*.4,box.y+box.height*.4);await p.mouse.down()
  await p.mouse.move(box.x+box.width*.62,box.y+box.height*.5,{steps:5});await p.mouse.up()
  assert.notEqual((await state()).sig,initial.sig)
  assert.notEqual(await p.inputValue('#yaw3D'),'30')
  await shot('rotated')
  await p.click('#top3D');const top=await state()
  assert(top.ring>100)
  await p.click('#ring3D');assert((await state()).ring<top.ring/20)
  await p.click('#crop3D');const cropped=await state()
  assert(cropped.visible<top.visible)
  await p.click('#ring3D')
  await p.click('#relief3D');assert.notEqual((await state()).sig,cropped.sig)
  await shot('relief')
  await p.click('#side3D');await state();await shot('side')
  await p.click('#plus3D');assert.equal(await p.textContent('#fit3D'),'125%')
  await p.click('#reset3D');assert.equal(await p.textContent('#fit3D'),'100%')
  await p.setViewportSize({width:390,height:844})
  await state();await shot('narrow')
  assert(await p.evaluate(()=>$('surface3D').scrollWidth===$('surface3D').clientWidth))
  await p.click('#close3D')
  assert.deepEqual(await p.evaluate(()=>frames[0].poly),poly)
  assert.deepEqual(errors,[])
  console.log('Offline 3D rotation, projection, clipping, controls, narrow screen and read-only checks OK.',initial)
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
