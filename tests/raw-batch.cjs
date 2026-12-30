// Local integration test. Pass two TIFFs and two CZIs (0 h then 24 h for
// each) or use the local Col-0 and sample 3 fixtures. No images are sent.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {pathToFileURL}=require('node:url'),{inflateRawSync,crc32}=require('node:zlib')
const {chromium}=require('playwright')
const out='checks/v15/raw-batch'
fs.mkdirSync(out,{recursive:true})
function verifyGrowth(r){
 assert.equal(r.growthMode,'all')
 assert.deepEqual(r.sam.map(m=>m.count),[r.size.length,r.parents.length])
 for(const m of r.sam){
  assert(m.area>=m.projectedArea&&m.projectedArea>0)
  assert.equal(m.radius,Math.sqrt(m.projectedArea/Math.PI))
  assert(m.arc>0&&m.curvature>0&&m.profiles>=9)
 }
 const expected=[]
 for(const [id,area] of r.size){
  const kids=r.parents.filter(row=>row[1]===id)
  if(!kids.length)continue
  const sum=kids.reduce((s,row)=>s+row[3],0),ratio=sum/area,rate=(ratio-1)/24
  expected.push([id,area,kids.map(row=>row[0]).join(', '),kids.length,sum,ratio,24,rate,100*rate])
 }
 assert(expected.length>0)
 assert.deepEqual(r.growth,expected)
 assert.equal(r.meanRgr,expected.reduce((s,row)=>s+row[7],0)/expected.length)
}
// Accept either one directory per pair, or a ZIP of individual archives.
function verifyZip(bytes,counts={}){
 let pos=0
 while(bytes.readUInt32LE(pos)===0x04034b50){
  const n=bytes.readUInt16LE(pos+26),start=pos+30+n+bytes.readUInt16LE(pos+28),end=start+bytes.readUInt32LE(pos+18)
  const name=bytes.toString('utf8',pos+30,pos+30+n).split('/').pop()
  const raw=bytes.subarray(start,end),data=bytes.readUInt16LE(pos+8)===8?inflateRawSync(raw):raw
  assert.equal(data.length,bytes.readUInt32LE(pos+22),name)
  assert.equal(crc32(data),bytes.readUInt32LE(pos+14),name)
  if(name.endsWith('.zip'))verifyZip(data,counts)
  else if(/\.(jpg|mgxm|xlsx)$/.test(name)){
   assert(data.length>1000,name)
   counts[name]=(counts[name]||0)+1
  }
  pos=end
 }
 assert.equal(bytes.readUInt32LE(pos),0x02014b50)
 return counts
}
;(async()=>{
 const paths=process.argv.length>2?process.argv.slice(2):
  ['checks/v10/col0.tif','checks/v10/col24.tif','../work/raw/3_0.czi','../work/raw/3_24.czi']
 assert.equal(paths.length,4)
 const [t0,t24,c0,c24]=paths.map(v=>fs.realpathSync(v))
 function damaged(h){
  const file=path.resolve(out,'损坏_'+h+'.tif')
  fs.writeFileSync(file,'Invalid TIFF fixture '+h)
  return file
 }
 const source=[t24,damaged(0),c0,damaged(24),t0,c24]
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking']})
 const p=await browser.newPage({viewport:{width:1550,height:980},offline:true,acceptDownloads:true,serviceWorkers:'block'})
 const errors=[],net=[],prompts=[]
 let cancelSave=true
 p.setDefaultTimeout(15000)
 p.on('pageerror',e=>errors.push(e.message))
 p.on('dialog',async d=>{
  prompts.push(d.message())
  if(cancelSave&&d.message().includes('保存即接受')){cancelSave=false;await d.dismiss()}
  else await d.accept()
 })
 p.on('request',r=>{if(/^https?:/.test(r.url()))net.push(r.url())})
 const click=id=>p.click('#'+id),shot=name=>p.screenshot({path:out+'/'+name+'.png'})
 const rows=p.locator('#rawRows tr')
 const saved=()=>p.evaluate(async()=>(await studyStorage.load()).book.projects[0])
 const queue=async()=>{
  await click('stBatchImport')
  await p.waitForSelector('#rawQueue[open]')
 }
 try{
  await p.goto(pathToFileURL(path.resolve('dist/MGX-Auto-0.15.1.html')).href)
  await click('openStudy')
  await queue()
  await p.setInputFiles('#rawFiles',source)
  await p.waitForFunction(()=>$('rawRows').querySelectorAll('tr').length>=3)
  const slots=await rows.evaluateAll(rs=>rs.map(row=>['early','late'].map(k=>row.querySelector('select[data-slot="'+k+'"]').value)))
  console.log('Auto-paired slots',slots)
  assert.deepEqual(slots.slice().sort(),[['1','3'],['2','5'],['4','0']])
  const names={1:'损坏',2:'CZI',4:'TIFF'}
  for(const [i,[a]] of slots.entries()){
   const input=rows.nth(i).locator('input[data-name]')
   await input.fill(names[a]);await input.press('Tab')
  }
  await shot('paired')
  const start=Date.now()
  await click('rawRun')
  await p.waitForFunction(()=>$('rawStop').hidden&&$('rawRows').querySelectorAll('[data-review]:enabled').length===2,
   null,{timeout:420000,polling:1000})
  console.log('Processed in',Math.round((Date.now()-start)/1000),'s',await rows.allInnerTexts())
  await shot('completed')
  const invalid=rows.nth(slots.findIndex(([a])=>a==='1'))
  assert.equal(await invalid.locator('[data-keep]:enabled').count(),0)
  assert.equal(await invalid.locator('[data-review]:enabled').count(),0)
  assert.match(await invalid.innerText(),/失败|错误|损坏|无法|不支持/)
  const empty=await saved()
  assert.equal(empty.samples.length,0)
  assert.deepEqual(empty.groups.map(g=>g.capacity),[12,12])
  const keep=rows.locator('input[data-keep]:enabled')
  assert.equal(await keep.count(),2)
  await keep.nth(0).check();await keep.nth(1).check()
  const [download]=await Promise.all([p.waitForEvent('download',{timeout:120000}),click('rawZip')])
  assert.match(download.suggestedFilename(),/0\.15-批量结果/)
  const archive=out+'/results.zip'
  await download.saveAs(archive)
  const counts=verifyZip(fs.readFileSync(archive))
  for(const name of ['0h.mgxm','24h.mgxm','analysis.xlsx','growth.jpg','asy.jpg','qc.jpg','size.jpg','proliferation.jpg'])
   assert.equal(counts[name],2,name)
  console.log('ZIP verified',counts)
  await p.selectOption('#rawGroup','new')
  await p.fill('#rawNewName','批量原图测试')
  await click('rawSave')
  await p.waitForFunction(()=>!$('rawSave').disabled)
  assert.equal(cancelSave,false)
  assert.match(prompts.at(-1),/保存即接受当前有效关联.*RGR.*纳入统计/)
  assert.match(prompts.at(-1),/自动候选/)
  assert.deepEqual(await saved(),empty)
  await click('rawSave')
  await p.waitForFunction(async()=>(await studyStorage.load()).book.projects[0].samples.length===2,null,{polling:300})
  const book=await saved()
  assert.equal(book.id,empty.id)
  assert.deepEqual(book.groups.slice(0,2),empty.groups)
  assert.equal(book.groups.length,3)
  assert.equal(book.groups[2].name,'批量原图测试')
  assert.equal(book.groups[2].capacity,12)
  assert.deepEqual(book.samples.map(s=>s.name).sort(),['CZI','TIFF'])
  for(const {name,groupId,result:r} of book.samples){
   assert.equal(groupId,book.groups[2].id)
   assert.deepEqual(r.files,(name==='TIFF'?[t0,t24]:[c0,c24]).map(f=>path.basename(f)))
   assert(r.size.length>100&&r.parents.length>100)
   assert.equal(r.provisional,true)
   assert([...r.parents,...r.edges].every(row=>['候选','待核查','未关联'].includes(row[7])))
   verifyGrowth(r)
   console.log(name,'cells',r.size.length,'retained',r.parents.length,'edges',r.edges.length,'growth',r.growth.length)
  }
  assert.equal((await rows.allInnerTexts()).filter(text=>text.includes('已保存')).length,2)
  await shot('saved')
  await rows.locator('[data-preview]').first().click()
  await p.waitForFunction(()=>$('rawQC').naturalWidth>100)
  await click('rawViewClose')
  await click('rawSave')
  await p.waitForFunction(()=>$('rawMessage').innerText.includes('重复原图'))
  assert.deepEqual(await saved(),book)
  if(await p.isVisible('#rawClose'))await click('rawClose')
  await p.waitForFunction(()=>$('study').open&&!$('rawQueue').open&&$('stContent').querySelectorAll('[data-batch]').length===2)
  await shot('group')
  await queue()
  await rows.locator('[data-review]:enabled').first().click()
  await p.waitForFunction(()=>!job&&!$('editor').hidden&&frames.length===2&&!$('rawQueue').open,
   null,{timeout:180000})
  const review=await p.evaluate(()=>({phase,names:files.map(f=>f.name)}))
  assert(['sam','cells'].includes(review.phase))
  assert(book.samples.some(s=>JSON.stringify(s.result.files)===JSON.stringify(review.names)))
  await shot('review')
  const original=book.samples.find(s=>JSON.stringify(s.result.files)===JSON.stringify(review.names))
  await p.evaluate(()=>{window.progressNotes=[];worker.addEventListener('message',e=>{if(e.data.text)window.progressNotes.push(e.data.text)})})
  await click('next')
  await p.waitForFunction(()=>phase==='cells'&&!job,null,{timeout:120000})
  assert((await p.evaluate(()=>window.progressNotes)).some(s=>s.includes('读取已计算的分割')))
  assert(await p.isChecked('#acceptLinks'))
  // Correct a single-descendant family after saving the automatic candidate.
  // The existing sample must not change until the user confirms replacement.
  const [mother,,child]=original.result.growth.find(row=>row[3]===1)
  await p.evaluate(id=>selectCell(1,id,true),Number(child))
  assert.equal(await p.evaluate(()=>chosen.early),mother)
  await click('unlink')
  assert.equal(await p.evaluate(id=>parentOf(id),Number(child)),null)
  await shot('correction')
  const exportEvent=p.waitForEvent('download',{timeout:120000})
  await click('next')
  await (await exportEvent).saveAs(out+'/reviewed.zip')
  assert.deepEqual(await saved(),book)
  await click('assignPair')
  await p.waitForSelector('#stEdit[open]')
  await click('stCommit')
  await p.waitForFunction(()=>!$('stEdit').open)
  const updated=await saved()
  assert.equal(updated.samples.length,2)
  const corrected=updated.samples.find(s=>s.id===original.id).result
  assert(!corrected.provisional)
  assert.equal(corrected.parents.find(row=>row[0]===Number(child))[7],'人工取消')
  verifyGrowth(corrected)
  assert.deepEqual(corrected.growth,original.result.growth.filter(row=>row[0]!==mother))
  assert.deepEqual(updated.samples.find(s=>s.id!==original.id),book.samples.find(s=>s.id!==original.id))
  assert.match(await p.textContent('#savePairLabel'),/已保存/)
  await queue()
  const edited=rows.nth(slots.findIndex(([a])=>names[a]===original.name))
  assert.match(await edited.innerText(),/已单独导出.*已保存/)
  assert((await edited.innerText()).includes('RGR '+corrected.growth.length+' 个母细胞'))
  const [latest]=await Promise.all([p.waitForEvent('download'),edited.locator('[data-download]').click()])
  await latest.saveAs(out+'/from-queue.zip')
  assert(fs.readFileSync(out+'/reviewed.zip').equals(fs.readFileSync(out+'/from-queue.zip')))
  await click('rawSave')
  await p.waitForFunction(()=>$('rawMessage').innerText.includes('重复原图'))
  assert.deepEqual(await saved(),updated)
  await shot('updated')
  assert.deepEqual(errors,[]);assert.deepEqual(net,[])
  console.log('PASS: TIFF/CZI, corrupt pair isolated, ZIP, automatic RGR, cancel, save, unlink, replacement and queue export',review)
 }catch(e){
  console.error('Queue state:',await p.evaluate(()=>document.querySelector('#rawQueue')?.innerText),errors)
  await shot('failure')
  throw e
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
