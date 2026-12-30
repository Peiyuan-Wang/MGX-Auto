// Reproduce the old "2 pairs, n = 0" state in a disposable offline profile.
const {chromium}=require('playwright')
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
const {randomUUID}=require('node:crypto'),{pathToFileURL}=require('node:url')
const out='checks/v15/recalculate'
fs.mkdirSync(out,{recursive:true})
const {summarize,studySnapshot}=Function(fs.readFileSync('export.js','utf8')+'\nreturn {summarize,studySnapshot}')()
const groups=['模拟对照','模拟处理'].map(name=>({id:randomUUID(),name}))
function sample(k){
 const time=new Date().toISOString()
 const cell=(area,i)=>({id:i+1,area,center:[i,0,0],reasons:[]})
 const d={meta:{},rim:new Set([3]),growthMode:'manual',provisional:k===0,
  early:[20,40,30,20].map(cell),late:[12,12+k,15,50,23].map(cell)}
 for(const c of d.late){
  c.parent=[1,1,3,2,null][c.id-1];c.autoParent=c.parent;c.overlap=.75
 }
 d.late[1].reasons=['重叠偏低']
 summarize(d)
 const r=studySnapshot(d,[{name:'S'+k+'-0.tif'},{name:'S'+k+'-24.tif'}],[String(k).repeat(64),'e'.repeat(64)])
 delete r.growthMode
 if(k===3)for(const field of ['growth','meanRgr','edges','hours'])delete r[field]
 return {id:randomUUID(),createdAt:time,updatedAt:time,name:'示例 '+(k+1),groupId:groups[k<2?0:1].id,result:r}
}
const old={version:1,groups,samples:[0,1,2,3].map(sample)}
// A pre-0.12 fixture must have no sparse late IDs.
const legacy=old.samples[3].result
legacy.parents[2][0]=3;legacy.parents[3][0]=4;legacy.size[1][6]='3'
;(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking']})
 try{
  const p=await browser.newPage({viewport:{width:1490,height:940},offline:true,acceptDownloads:true})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.on('dialog',d=>d.accept())
  p.setDefaultTimeout(7500)
  const click=s=>p.locator(s).first().click()
  const shot=name=>p.screenshot({path:out+'/'+name+'.png'})
  const ready=()=>p.waitForFunction(()=>!$('stRefresh').disabled&&$('stContent').children.length)
  const load=()=>p.evaluate(async()=>(await studyStorage.load()).book)
  const open=async()=>{await click('#openStudy');await ready()}
  try{
   await p.goto(pathToFileURL(path.resolve('dist/MGX-Auto-0.15.1.html')).href)
   await p.evaluate(async book=>{
    await studyStorage.load()
    const db=await new Promise((ok,fail)=>{
     const req=indexedDB.open('mgx-auto-study',1)
     req.onsuccess=()=>ok(req.result);req.onerror=fail
    })
    await new Promise((ok,fail)=>{
     const tx=db.transaction('snapshots','readwrite')
     tx.objectStore('snapshots').put({revision:'old',data:new Blob([JSON.stringify(book)])},'v12-current')
     tx.oncomplete=ok;tx.onabort=fail
    })
    db.close()
   },old)
   await open()
   const migrated=await load()
   assert.equal(migrated.version,2)
   assert.equal(migrated.projects.length,1)
   assert.deepEqual(migrated.projects[0].samples,old.samples)
   assert.deepEqual(migrated.projects[0].groups,groups.map(g=>({...g,capacity:12})))
   await click('[data-group="'+groups[1].id+'"]');await click('[data-tab=meanRgr]')
   assert.equal(await p.locator('.stChart circle').count(),0)
   await shot('before');await click('#stRecalcGrowth')
   assert.equal(await p.locator('#stBulkPreview tbody tr').count(),2)
   assert.match(await p.innerText('#stBulkPreview'),/0 → 2/)
   await shot('preview');await click('#stBulkCancel')
   assert.deepEqual(await load(),migrated)
   assert.equal(await p.evaluate(async()=>(await studyStorage.load()).revision),'old')
   await click('#stRecalcGrowth');await click('#stBulkConfirm');await ready()
   const updated=(await load()).projects[0]
   assert.equal(updated.id,migrated.projects[0].id)
   for(const [i,s] of updated.samples.entries()){
    const r=s.result
    if(i>=2){assert.deepEqual(s,old.samples[i]);continue}
    assert.equal(r.growthMode,'all')
    assert.deepEqual(r.growth.map(g=>g[0]),[1,2])
    assert.equal(r.meanRgr,(((24+i)/20-1)/24+(50/40-1)/24)/2)
    for(const k of ['size','parents','asy','edges','rate','meanSize','meanAsy','provisional'])
     assert.deepEqual(r[k],old.samples[i].result[k])
   }
   assert.equal(await p.locator('.stChart circle').count(),2)
   assert.equal(await p.locator('#stRecalcGrowth').count(),0)
   await shot('after')
   const event=p.waitForEvent('download');await click('#stExcel')
   await (await event).saveAs(out+'/updated.xlsx')
   await click('#stUndo');await ready();assert.deepEqual(await load(),migrated)
   await click('[data-tab=list]');await click('[data-batch]');await click('#stBatchGrowth')
   assert.equal(await p.locator('#stBulkPreview tbody tr').count(),1)
   await click('#stBulkConfirm');await ready()
   await p.reload();await open()
   const final=(await load()).projects[0]
   assert.equal(final.samples[0].result.growthMode,'all')
   assert.deepEqual(final.samples.slice(1),old.samples.slice(1))
   assert.deepEqual(errors,[])
   console.log('PASS: 0.12 n=0 → n=2, preview, cancel, hidden group, edge, Excel, undo, subset, reload.')
  }catch(e){
   console.error(errors,await p.evaluate(()=>['stMsg','stBulkError'].map(key=>document.getElementById(key)?.textContent)))
   await shot('failure');throw e
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
