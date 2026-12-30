// Run after build.py with a local pair of Z stacks, optional alternate build path.
const {chromium}=require('playwright')
const {pathToFileURL}=require('node:url')
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
;(async()=>{
 const [early,late,page='dist/MGX-Auto-0.15.1.html']=process.argv.slice(2)
 assert(early&&late,'Usage: node tests/alignment.cjs <0h> <24h>')
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking']})
 const p=await browser.newPage({viewport:{width:1550,height:965},offline:true,deviceScaleFactor:1.5})
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 p.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
 p.on('dialog',d=>d.accept())
 const click=id=>p.click('#'+id),ready=()=>p.waitForFunction(()=>!job)
 const shot=k=>p.screenshot({path:'checks/alignment-'+k+'.png',scale:'css'})
 const moveTo=async xy=>p.mouse.move(xy[0],xy[1])
 const drag=async(xy,dx,dy)=>{
  await moveTo(xy);await p.mouse.down()
  await p.mouse.move(xy[0]+dx,xy[1]+dy,{steps:4});await p.mouse.up()
 }
 // Use the actual rendering matrix. Tests do not duplicate the inverse
 // pointer calculation in application code.
 const screen=xy=>p.evaluate(xy=>{
  const f=frames[0],c=f.canvas,r=c.getBoundingClientRect()
  const {x,y}=c.getContext('2d').getTransform().transformPoint(new DOMPoint(...xy))
  return [r.left+x/Math.min(devicePixelRatio,2),r.top+y/Math.min(devicePixelRatio,2)]
 },xy)
 const all=()=>p.evaluate(()=>frames.map(f=>({poly:f.poly,angle:f.viewAngle||0,match:f.alignment,z:f.z,cx:f.cx,cy:f.cy})))
 const manual=angle=>p.locator('#angleSlider').evaluate((el,v)=>{el.value=v;el.dispatchEvent(new Event('input'))},angle)
 try{
  fs.mkdirSync('checks',{recursive:true})
  p.setDefaultTimeout(120000)
  await p.goto(pathToFileURL(path.resolve(page)).href)
  await p.setInputFiles('#f0',early);await p.setInputFiles('#f1',late)
  await click('run');await p.waitForFunction(()=>!job&&(frames.length||$('err').textContent))
  assert.equal(await p.textContent('#err'),'')
  const [a,b]=await all()
  console.log('initial alignment',a.match)
  assert(!a.match.weak)
  assert.equal(a.angle,a.match.angle*Math.PI/180)
  assert.equal(b.angle,0)
  await shot('sam')
  await click('angleToggle');await manual(90);await shot('manual')
  const c=await screen(a.poly[0])
  await drag(c,15,0)
  const [d,e]=await all()
  assert.deepEqual(e,b)
  assert(Math.abs(d.poly[0][0]-a.poly[0][0])<.01)
  assert(Math.abs(d.poly[0][1]-a.poly[0][1]+15/a.z)<.1)
  await click('undo')
  assert.deepEqual((await all())[0].poly,a.poly)
  await click('angleReset');assert.equal((await all())[0].angle,0)
  await click('angleAuto');await ready();assert.deepEqual(await all(),[a,b])
  await click('angleToggle')
  await p.click('[data-tool="pan"]:visible')
  await drag(await screen([a.cx,a.cy]),18,20)
  const pan=await screen([a.cx,a.cy])
  const expected=await p.evaluate(()=>{const r=frames[0].canvas.getBoundingClientRect();return [r.left+r.width/2+18,r.top+r.height/2+20]})
  assert(Math.hypot(pan[0]-expected[0],pan[1]-expected[1])<.2)
  await moveTo(pan);await p.mouse.wheel(0,-165);await p.waitForFunction(z=>frames[0].z>z,a.z)
  const zoom=await screen([a.cx,a.cy])
  assert(Math.hypot(zoom[0]-pan[0],zoom[1]-pan[1])<1)
  await click('fitAll')
  const fit=await p.evaluate(()=>frames[0].canvas.getBoundingClientRect().toJSON())
  for(const corner of await p.evaluate(()=>{const {W,H}=frames[0];return [[0,0],[W,0],[W,H],[0,H]]})){
   const [x,y]=await screen(corner)
   assert(x>fit.left&&x<fit.right&&y>fit.top&&y<fit.bottom)
  }
  await click('fit')
  assert.deepEqual(await all(),[a,b])
  await click('next');await ready()
  const candidate=await p.evaluate(()=>{
   const f=frames[0],xy=[f.cx,f.cy],id=visibleCell(f,xy)
   return {id,xy,t:scene.meta.t}
  })
  assert(candidate.id)
  const q=await screen(candidate.xy)
  await p.mouse.click(...q)
  assert.equal(await p.evaluate(()=>chosen.early),candidate.id)
  await shot('cells')
  assert.deepEqual(errors,[])
  console.log('pan, zoom, rotation reset, automatic recomputation, editing, undo, point selection passed. Tracking rotation',candidate.t)
 }catch(e){
  console.error(errors)
  await shot('error')
  throw e
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
