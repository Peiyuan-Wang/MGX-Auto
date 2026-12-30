// Exercise the final offline HTML with a disposable Chrome profile.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {pathToFileURL}=require('node:url'),{randomUUID}=require('node:crypto')
const {inflateRawSync}=require('node:zlib'),{chromium}=require('playwright')
const out='checks/v15/batch'
fs.mkdirSync(out,{recursive:true})
function fixture(){
 const groups=['模拟对照','模拟处理'].map((name,i)=>({id:randomUUID(),name,capacity:i?50:12})),samples=[]
 for(const [i,g] of groups.entries())for(let k=0;k<(i?48:3);k++){
  const j=samples.length,t=new Date().toISOString(),key=j.toString(16).padStart(64,'0')+':'+'e'.repeat(64)
  const result={key,files:[j+'-0.tif',j+'-24.tif'],size:[[1,22,0,0,0,1,'1','']],
   parents:[[1,1,.93,22,0,0,0,'人工确认','',1]],asy:[],meanSize:22,rate:0,meanAsy:null,poor:false}
  // Keep both legacy 0.11 and current results in the test library.
  if(j%2===0)Object.assign(result,{growth:[[1,22,'1',1,22,1,24,0,0]],meanRgr:0,hours:24,edges:[]})
  samples.push({id:randomUUID(),groupId:g.id,name:k?'样本-'+j:'同名',createdAt:t,updatedAt:t,result})
 }
 return {id:randomUUID(),name:'批量操作',groups,samples}
}
function sampleSheet(file){
 const buf=fs.readFileSync(file)
 for(let pos=0;buf.readUInt32LE(pos)===0x04034b50;){
  const n=buf.readUInt16LE(pos+26),start=pos+30+n+buf.readUInt16LE(pos+28),end=start+buf.readUInt32LE(pos+18)
  if(buf.toString('utf8',pos+30,pos+30+n)==='xl/worksheets/sheet2.xml')
   return inflateRawSync(buf.subarray(start,end)).toString()
  pos=end
 }
 throw Error('Missing sample sheet')
}
;(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking']})
 const p=await browser.newPage({viewport:{width:1440,height:920},offline:true,acceptDownloads:true})
 const errors=[]
 p.setDefaultTimeout(7000)
 p.on('dialog',d=>d.accept());p.on('pageerror',e=>errors.push(e.message))
 const click=s=>p.click(s),ready=()=>p.waitForFunction(()=>!$('stRefresh').disabled&&$('study').open&&!$('stBulk').open)
 const original=fixture(),{groups,samples}=original
 const other={id:randomUUID(),name:'其他项目',groups:structuredClone(groups),samples:structuredClone(samples.slice(0,2))}
 const library={version:2,projects:[original,other]}
 const saved=async()=>{
  const book=await p.evaluate(async()=>(await studyStorage.load()).book)
  assert.equal(book.version,2)
  assert.equal(book.projects.length,2)
  assert.deepEqual(book.projects[1],other)
  return book.projects[0]
 }
 const submit=async()=>{await click('#stBulkConfirm');await ready()}
 const select=async(...indices)=>{for(const i of indices)await p.check('[data-batch="'+samples[i].id+'"]')}
 const filter='[data-group="'+groups[1].id+'"]'
 const undo=async()=>{await click('#stUndo');await ready();assert.deepEqual(await saved(),original)}
 const open=async()=>{await click('#openStudy');await ready()}
 const preview=async n=>assert.equal(await p.locator('#stBulkPreview tbody tr').count(),n)
 const blocked=async pattern=>{
  assert(await p.isDisabled('#stBulkConfirm'));assert.match(await p.textContent('#stBulkError'),pattern)
 }
 try{
  await p.goto(pathToFileURL(path.resolve(process.argv[2]||'dist/MGX-Auto-0.15.1.html')).href)
  await open()
  assert(await p.isVisible('#stBatchImport')&&await p.isEnabled('#stBatchImport'))
  await click('#stClose')
  await p.evaluate(b=>studyStorage.save('empty',b),library)
  await open()
  assert(await p.isDisabled('#stBatchDelete'))
  await select(0)
  assert(await p.$eval('#stBatchAll',e=>e.indeterminate))
  await click('#stBatchMove');await p.selectOption('#stBulkTarget',groups[1].id)
  await blocked(/重复/);await click('#stBulkCancel')
  await select(1,2);await click('#stBatchMove');await preview(3);await blocked(/容量/)
  await click('#stBulkCancel');assert.deepEqual(await saved(),original)
  await p.check('#stBatchAll')
  assert.equal(await p.locator('[data-batch]:checked').count(),51)
  await p.uncheck(filter)
  assert.equal(await p.textContent('#stBatchTotal'),'勾选 0 / 3 个')
  assert(await p.isDisabled('#stBatchDelete'))
  await p.check(filter)
  await select(1,2,4)
  await p.screenshot({path:out+'/list.png'})
  const [download]=await Promise.all([p.waitForEvent('download'),click('#stBatchExcel')])
  await download.saveAs(out+'/subset.xlsx')
  const xml=sampleSheet(out+'/subset.xlsx')
  assert.equal(xml.match(/<row /g).length,4)
  for(const [i,s] of samples.entries())assert.equal(xml.includes(s.id),[1,2,4].includes(i))
  await click('#stBatchRename');await preview(3)
  await p.fill('#stBulkPrefix','编号');await p.fill('#stBulkStart','7')
  assert.deepEqual(await p.locator('#stBulkPreview tbody tr td:last-child').allTextContents(),['编号-07','编号-08','编号-09'])
  await p.screenshot({path:out+'/rename.png'});await submit()
  let after=await saved()
  assert.deepEqual([1,2,4].map(i=>after.samples[i].name),['编号-07','编号-08','编号-09'])
  assert.deepEqual(after.samples.map(s=>s.result),samples.map(s=>s.result))
  await undo()
  // A sample already in the destination counts once and keeps its timestamp.
  await select(1,2,4);await click('#stBatchMove');await p.selectOption('#stBulkTarget',groups[1].id)
  await submit()
  after=await saved()
  assert.equal(after.samples.filter(s=>s.groupId===groups[1].id).length,50)
  assert.deepEqual(after.samples[4],samples[4])
  assert.deepEqual(after.samples.map(s=>s.result),samples.map(s=>s.result))
  await undo()
  await select(1,2);await click('#stBatchMove');await p.selectOption('#stBulkTarget','new')
  await p.fill('#stBulkName',groups[0].name);await blocked(/已存在/)
  await p.fill('#stBulkName','新组');await submit()
  after=await saved()
  assert.equal(after.groups[2].name,'新组')
  assert.equal(after.groups[2].capacity,12)
  assert.deepEqual(after.samples.filter(s=>s.groupId===after.groups[2].id).map(s=>s.id),[samples[1].id,samples[2].id])
  await undo()
  await p.uncheck(filter);await p.check('#stBatchAll')
  await click('#stBatchDelete');await preview(3);await click('#stBulkCancel')
  assert.deepEqual(await saved(),original)
  await click('#stBatchDelete');await submit()
  assert.deepEqual((await saved()).samples,samples.slice(3))
  await p.reload();await open();assert.deepEqual((await saved()).samples,samples.slice(3))
  await undo()
  // A concurrent update invalidates the entire pending deletion.
  await select(1,2);await click('#stBatchDelete')
  await p.evaluate(async()=>{
   const {book,revision}=await studyStorage.load()
   book.projects[0].groups[0].name='另一窗口'
   await studyStorage.save(revision,book)
  })
  await click('#stBulkConfirm')
  await p.waitForFunction(()=>$('stBulkError').textContent.includes('另一窗口'))
  after=await saved()
  assert.equal(after.groups[0].name,'另一窗口')
  assert.deepEqual(after.samples,samples)
  await click('#stBulkCancel');await click('#stRefresh');await ready()
  await p.setViewportSize({width:390,height:844})
  await select(1,2);await click('#stBatchRename')
  await p.fill('#stBulkPrefix','手机端预览')
  assert(await p.$eval('#stBulk',d=>d.scrollWidth<=d.clientWidth+1))
  await p.screenshot({path:out+'/narrow.png'})
  assert.deepEqual(errors,[])
  console.log('PASS: batch list, filtering, XLSX subset, rename, limits, moves, delete, recovery, concurrency, narrow layout')
 }catch(e){
  await p.screenshot({path:out+'/failure.png'})
  console.error(await p.evaluate(()=>['stMsg','stBulkError'].map(k=>document.getElementById(k)?.textContent)),errors)
  throw e
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
