// Simulate successive offline versions sharing an isolated browser profile.
const assert=require('node:assert/strict'),path=require('node:path')
const {pathToFileURL}=require('node:url'),{chromium}=require('playwright')
const {readFileSync}=require('node:fs')
async function load(p){
  if(!process.argv.includes('--source'))
    return p.goto(pathToFileURL(path.resolve('dist/MGX-Auto-0.15.1.html')).href)
  const shared=readFileSync('service/study-data.mjs','utf8').replace(/^export /gm,'')
  const storage=readFileSync('study-storage.js','utf8')
  await p.route('https://local.invalid/',r=>r.fulfill({contentType:'text/html; charset=utf-8',
    body:'<script>const connectedPage=false;\n'+shared+'\n;\n'+storage+'</script>'}))
  await p.goto('https://local.invalid/')
}
;(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking']})
  try{
    for(const [latest,history] of [[11,true],[12,true],[13,true],[13,false],[14,true],[14,false]]){
      const p=await browser.newPage({offline:true})
      await load(p)
      const keys=[]
      for(let v=11;v<=latest;v++){
        const prefix=v===11?'':'v'+v+'-'
        keys.push(prefix+'current')
        if(v<latest||history)keys.push(prefix+'previous')
      }
      const data=await p.evaluate(async keys=>{
        const initial=await studyStorage.load()
        const stable=JSON.stringify(initial)===JSON.stringify(await studyStorage.load())
        const db=await new Promise((ok,fail)=>{
          const req=indexedDB.open('mgx-auto-study',1)
          req.onsuccess=()=>ok(req.result);req.onerror=fail
        })
        const snapshot=revision=>{
          const group={id:crypto.randomUUID(),name:revision}
          const book=revision.startsWith('v14-')?{
            version:2,projects:[{id:crypto.randomUUID(),name:'旧项目',groups:[{...group,capacity:33}],samples:[]}],
            outputDefaults:{pair:['excel','growth']}
          }:{version:1,groups:[group],samples:[]}
          return {revision,data:new Blob([JSON.stringify(book)])}
        }
        const write=rows=>new Promise((ok,fail)=>{
          const tx=db.transaction('snapshots','readwrite'),store=tx.objectStore('snapshots')
          for(const [key,value] of rows)store.put(value,key)
          tx.oncomplete=ok;tx.onabort=fail
        })
        await write(keys.map(k=>[k,snapshot(k)]))
        const read=key=>new Promise((ok,fail)=>{
          const req=db.transaction('snapshots').objectStore('snapshots').get(key)
          req.onsuccess=()=>ok(req.result);req.onerror=fail
        })
        const first=await studyStorage.load(),undo=await studyStorage.previous()
        const migrated=first.book.projects[0]
        const untouched=(await read('v15-current'))===undefined
        let stale=false
        try{await studyStorage.save('stale',emptyStudy())}catch(e){stale=e.message.includes('另一窗口')}
        const next=emptyStudy()
        next.outputDefaults={single:['excel'],study:['m-count']}
        next.projects.push(newStudyProject('新项目'))
        const saved=await studyStorage.save(first.revision,next)
        const current=await studyStorage.load(),previous=await studyStorage.previous()
        const old=[]
        for(const key of keys){
          const row=await read(key)
          const original=JSON.parse(await row.data.text())
          old.push([row.revision,(original.projects?.[0]||original).groups[0].name])
        }
        const own=(await read('v15-current')).revision===saved.revision
        const concurrent=await Promise.allSettled([studyStorage.save(current.revision,next),studyStorage.save(current.revision,next)])
        const staleWrites=concurrent.filter(r=>r.status==='rejected'&&r.reason.message.includes('另一窗口')).length
        const winner=concurrent.find(r=>r.status==='fulfilled')?.value
        const winnerPersisted=winner?.revision===(await studyStorage.load()).revision
        await write([['v15-current',{revision:'broken',data:new Blob(['bad JSON'])}]])
        const blocked=await Promise.allSettled([studyStorage.load(),studyStorage.save('broken',next)])
        const safe=blocked.every(r=>r.status==='rejected')&&(await read('v15-current')).revision==='broken'
        db.close()
        return {stable,first:first.revision,undo:undo?.revision||null,untouched,stale,own,
          migrated:[first.book.version,migrated.groups[0].name,migrated.groups[0].capacity,first.book.outputDefaults||null],
          count:current.book.projects[0].groups.length,projects:current.book.projects.length,defaults:current.book.outputDefaults,
          previous:previous.revision,stableProject:previous.book.projects[0].id===migrated.id,old,staleWrites,winnerPersisted,safe}
      },keys)
      const first=latest===11?'current':'v'+latest+'-current'
      const undo=history?first.replace('current','previous'):null
      assert.deepEqual(data,{stable:true,first,undo,untouched:true,stale:true,own:true,
        migrated:[2,first,latest===14?33:12,latest===14?{pair:['excel','growth']}:null],count:2,projects:2,defaults:{single:['excel'],study:['m-count']},
        previous:first,stableProject:true,old:keys.map(k=>[k,k]),staleWrites:1,winnerPersisted:true,safe:true})
      await p.close()
    }
    console.log('PASS: IndexedDB forks the newest 0.11–0.14 library on first save, preserves history and rejects corrupt or stale writes.')
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
