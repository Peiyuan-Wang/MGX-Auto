// Test the real offline and launcher UIs against disposable libraries only.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {pathToFileURL}=require('node:url'),{randomUUID}=require('node:crypto')
const {inflateRawSync}=require('node:zlib')
const {chromium}=require('playwright')
const out='checks/v15'
fs.mkdirSync(out,{recursive:true})
const {summarize,studySnapshot}=Function(fs.readFileSync('export.js','utf8')+'\nreturn {summarize,studySnapshot}')()
function workbookSheets(name){
 const buf=fs.readFileSync(out+'/'+name)
 for(let pos=0;buf.readUInt32LE(pos)===0x04034b50;){
  const n=buf.readUInt16LE(pos+26),start=pos+30+n+buf.readUInt16LE(pos+28),end=start+buf.readUInt32LE(pos+18)
  if(buf.toString('utf8',pos+30,pos+30+n)==='xl/workbook.xml'){
   const xml=inflateRawSync(buf.subarray(start,end)).toString()
   return Array.from(xml.matchAll(/<sheet name="([^"]+)"/g),m=>m[1])
  }
  pos=end
 }
 throw Error('Missing workbook XML')
}
function fixture(){
 const groups=['模拟对照组','模拟处理 A','模拟处理 B'].map(name=>({id:randomUUID(),name}))
 const samples=[]
 for(const [i,g] of groups.entries())for(let k=0;k<8;k++){
  const n=18+(k%3),div=(!k&&!i)?0:2+i+(k%3),t=i*8+k
  const cell=(area,id)=>({area,id,center:[id,.2,.3],reasons:[]})
  const d={early:Array.from({length:15},(_,j)=>cell(18+6*i+3*Math.sin(k*7+i)+Math.sin(j),j+1)),
   late:Array.from({length:n},(_,j)=>({...cell(15+Math.sin(j+k*1.3)+i*(j%2?2:-2),j+1),parent:j<2*div?1+Math.floor(j/2):null,manual:j<2*div,overlap:.82,autoParent:null})),meta:{poor:false}}
  summarize(d)
  const result=studySnapshot(d,[{name:'测试0.tif'},{name:'测试24.tif'}],[t.toString(16).padStart(64,'0'),'a'.repeat(64)])
  const time=new Date().toISOString()
  samples.push({id:randomUUID(),groupId:g.id,name:'模拟样本 '+(t+1),createdAt:time,updatedAt:time,result})
 }
 return {version:1,groups,samples}
}
;(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking']})
 let server
 const {createServer}=await import('../service/server.mjs')
 const dir=fs.mkdtempSync(path.join(out,'ui-')),errors=[]
 const start=async()=>{
  server=createServer({studyDir:dir,rubricDir:dir,apiKey:'',chatgpt:{status:()=>({connected:false,accounts:[]})}})
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
  return 'http://127.0.0.1:'+server.address().port
 }
 try{
  const p=await browser.newPage({viewport:{width:1440,height:920},acceptDownloads:true})
  p.setDefaultTimeout(6500)
  p.on('dialog',d=>d.accept());p.on('pageerror',e=>errors.push(e.message))
  await p.route('**/*',r=>/^https?:/.test(r.request().url())&&!r.request().url().startsWith('http://127.0.0.1:')?r.abort():r.continue())
  const click=s=>p.locator(s).first().click(),fill=(s,v)=>p.fill(s,v),ready=()=>p.waitForFunction(()=>!$('stRefresh').disabled&&$('study').open)
  const shot=s=>p.screenshot({path:out+'/ui-'+s+'.png'})
  const save=async()=>{await click('#stCommit');await p.waitForFunction(()=>!$('stEdit').open)}
  const library=()=>p.evaluate(async()=>(await studyStorage.load()).book)
  const get=async()=>(await library()).projects[0]
  const dl=async(s,k)=>{const event=p.waitForEvent('download');await click(s);await (await event).saveAs(out+'/'+k)}
  const model=fixture()
  const feed=async r=>{await p.evaluate(r=>{$('result').hidden=false;$('pick').hidden=true;studyUI.setResult(r)},r);await click('#assignPair');await p.waitForSelector('#stEdit[open]')}
  const track=async()=>{await click('#openStudy');await ready()}
  const transfer=async book=>{await p.setInputFiles('#stFile',{name:'test.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(book))});await p.waitForFunction(()=>$('stMsg').textContent.includes('已从备份'))}
  try{
   await p.goto(pathToFileURL(path.resolve('dist/MGX-Auto-0.15.1.html')).href)
   await shot('home');await track();await shot('empty');await click('#stStart');assert(await p.isVisible('#pick'))
   await feed(model.samples[0].result)
   const initial=await get()
   assert.deepEqual(initial.groups.map(g=>g.capacity),[12,12])
   assert.equal(await p.inputValue('#stTarget'),initial.groups[0].id)
   await p.selectOption('#stTarget','new')
   await fill('#stSampleName','样本 <&>');await fill('#stGroupName','对照组');await shot('save');await save()
   assert.equal((await get()).samples.length,1)
   assert.match(await p.textContent('#savePairLabel'),/已保存/)
   await click('#stClose');await feed({...model.samples[0].result,files:['a.tif','b.tif']})
   assert.match(await p.textContent('#stEditNote'),/替换/)
   await save();assert.equal((await get()).samples.length,1)
   await click('#stNewGroup');await fill('#stGroupName','新组');await fill('#stCapacity','50');await save()
   await click('[data-edit]');await p.selectOption('#stTarget',{index:3});await fill('#stSampleName','样本 2');await save()
   const a=await get()
   assert.equal(a.samples[0].groupId,a.groups[3].id)
   assert.equal(a.groups[3].capacity,50)
   await click('[data-rename]');await fill('#stGroupName','重命名');await save()
   assert.equal((await get()).groups[0].name,'重命名')
   await click('[data-edit]');await click('#stRemove');await ready()
   assert.equal((await get()).samples.length,0)
   await click('#stUndo');await ready();assert.equal((await get()).samples.length,1)
   await p.reload();await track();assert.equal((await get()).samples[0].name,'样本 2')
   const previous=await get()
   await click('#stNewProject');await fill('#stGroupName','独立项目');await save()
   const second=(await library()).projects[1]
   assert.equal(second.name,'独立项目')
   assert.deepEqual(second.groups.map(g=>g.capacity),[12,12])
   assert.equal(await p.locator('[data-batch]').count(),0)
   for(let i=3;i<=10;i++){
    await click('#stNewGroup');await fill('#stGroupName','扩展组 '+i);await save()
   }
   assert(await p.isDisabled('#stNewGroup'))
   await p.selectOption('#stProject',previous.id)
   assert.deepEqual(await get(),previous)
   assert.equal(await p.locator('[data-batch]').count(),1)
   await transfer(model)
   const migrated=await library()
   assert.equal(migrated.version,2)
   assert.equal(migrated.projects.length,1)
   assert.deepEqual(migrated.projects[0].samples,model.samples)
   assert.deepEqual(migrated.projects[0].groups,model.groups.map(g=>({...g,capacity:12})))
   await shot('list');assert(await p.isEnabled('#stNewGroup'))
   const rank=p.locator('[data-rank="'+model.samples[2].id+'"]')
   await rank.fill('1');await rank.press('Tab');await ready()
   const moved=await get()
   assert.deepEqual(moved.samples.slice(0,3),[model.samples[2],model.samples[0],model.samples[1]])
   assert.deepEqual(moved.samples.slice(3),model.samples.slice(3))
   await click('#stUndo');await ready();assert.deepEqual(await library(),migrated)
   await click('[data-tab=meanSize]');await shot('box')
   assert.equal(await p.locator('.stChart circle[data-detail]').count(),24)
   await click('.stChart circle');await click('[data-data=parents]');await shot('detail')
   assert.equal(await p.locator('#stDetail tbody tr').count(),18)
   await click('#stDetailClose')
   await click('[data-tab=meanRgr]');assert.equal(await p.locator('.stChart circle[data-detail]').count(),23)
   await shot('rgr')
   await click('.stChart circle');await click('[data-data=growth]')
   assert(await p.locator('#stDetail tbody tr').count()>0);await click('#stDetailClose')
   await click('[data-tab=meanAsy]');assert.equal(await p.locator('.stChart circle[data-detail]').count(),23)
   await p.selectOption('#stPlot','bar');await p.selectOption('#stErr','sd')
   await click('[data-tab=rate]');await p.selectOption('#stMethod','rank')
   await shot('bar')
   await dl('#stAllExcel','ui-all.xlsx')
   await click('[data-group]');await dl('#stExcel','ui-two.xlsx')
   await dl('#stBackup','ui-library.json')
   assert.deepEqual(JSON.parse(fs.readFileSync(out+'/ui-library.json')),migrated)
   await p.setViewportSize({width:390,height:840})
   assert(await p.evaluate(()=>$('study').scrollWidth<=$('study').clientWidth+1))
   await shot('mobile')
   await p.setViewportSize({width:1440,height:920})
   // First use a temporary filter. The workbook should change without
   // removing any original detail from the saved study.
   const growthSheet='#outPanel input[value="s-growth"]'
   const growthMetric='#outPanel input[value="m-meanRgr"]'
   await click('#stOptions');await p.uncheck(growthSheet);await p.uncheck(growthMetric)
   await click('#outApply');await dl('#stAllExcel','ui-custom.xlsx')
   const all=workbookSheets('ui-all.xlsx')
   assert(all.includes('growth')&&all.some(s=>s.startsWith('Prism RGR')))
   assert.deepEqual(workbookSheets('ui-custom.xlsx'),all.filter(s=>s!=='growth'&&!s.startsWith('Prism RGR')))
   assert.deepEqual(await library(),migrated)
   await p.reload();await track();await click('#stOptions')
   assert(await p.isChecked(growthSheet)&&await p.isChecked(growthMetric))
   await p.uncheck(growthSheet);await click('#outSave');await p.waitForSelector('#outDialog',{state:'hidden'})
   assert.deepEqual((await library()).projects,migrated.projects)
   await p.reload();await track();await click('#stOptions')
   assert.equal(await p.isChecked(growthSheet),false)
   assert.equal(await p.isChecked(growthMetric),true)
   await click('#outCancel')
   await p.goto(await start());await track()
   assert.deepEqual((await get()).groups.map(g=>g.capacity),[12,12])
   await transfer(model);await p.goto('about:blank');await new Promise(ok=>server.close(ok))
   await p.goto(await start());await track();assert.deepEqual(await library(),migrated)
   await click('[data-rename]');await click('#stRemove');await ready()
   assert.equal((await get()).samples.length,16)
   await click('#stUndo');await ready();assert.deepEqual(await library(),migrated)
   assert.deepEqual(errors,[])
   console.log('UI passed: projects, limits, sorting, save, replace, move, rename, delete, undo, backup, selected/all/custom XLSX, defaults, tabs, raw detail, points, 390px, offline reload, launcher restart.')
  }catch(e){await shot('error');console.log(errors,await p.evaluate(()=>['stMsg','stEditError'].map(id=>document.getElementById(id)?.textContent)));throw e}
 }finally{await browser.close();server?.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
