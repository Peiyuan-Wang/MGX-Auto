import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,existsSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {gzipSync} from 'node:zlib'
import {randomUUID} from 'node:crypto'
import {createStudyStore} from '../service/study-store.mjs'
import {emptyStudy,validateStudy} from '../service/study-data.mjs'

function tempStore(t){
  const dir=mkdtempSync(join(tmpdir(),'study15-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const path=v=>join(dir,v===11?'study.sqlite':'study-v'+v+'.sqlite')
  return {dir,store:createStudyStore(dir),path}
}
function historical(file,v,withUndo=true){
  // 0.14 uses projects and preferences. Older snapshots use the flat schema.
  const db=new DatabaseSync(file)
  try{
    db.exec('CREATE TABLE snapshots(seq INTEGER PRIMARY KEY,revision TEXT NOT NULL, data BLOB NOT NULL)')
    function insert(name){
      const revision=randomUUID(),groups=[{id:randomUUID(),name}]
      const book=v<14?{version:1,groups,samples:[]}:{
        version:2,projects:[{id:randomUUID(),name:'原项目',groups:[{...groups[0],capacity:45}],samples:[]}],
        outputDefaults:{pair:['excel','mesh'],single:['qc'],study:['m-count','s-points']}}
      db.prepare('INSERT INTO snapshots(revision,data) VALUES(?,?)').run(revision,gzipSync(JSON.stringify(book)))
      return {revision,book:validateStudy(book)}
    }
    const undo=withUndo?insert(v+'-prev'):null
    return {undo,old:insert(''+v)}
  }finally{db.close()}
}

for(const [latest,withUndo] of [[11,true],[12,true],[13,true],[13,false],[14,true],[14,false]]){
  test('0.15 forks 0.'+latest+(withUndo?' including undo':' without mixing older undo')+' and leaves older files intact',async t=>{
    const {dir,store,path}=tempStore(t),originals=new Map()
    let old,undo
    for(let v=11;v<=latest;v++){
      const row=historical(path(v),v,v!==latest||withUndo)
      originals.set(path(v),readFileSync(path(v)))
      old=row.old;undo=row.undo
    }
    assert.deepEqual(await store.read(),old)
    assert.deepEqual(await createStudyStore(dir).read(),old)
    assert.deepEqual(await store.read(true),undo)
    assert.equal(existsSync(path(15)),false)
    await assert.rejects(store.save({revision:randomUUID(),book:emptyStudy()}),/另一窗口/)
    assert.deepEqual(await store.read(),old)
    const next=structuredClone(old)
    next.book.projects[0].name='0.15'
    next.book.projects[0].groups[0].capacity=50
    const changed=await store.save(next)
    assert.deepEqual(await createStudyStore(dir).read(),changed)
    assert.deepEqual(await store.read(true),old)
    for(const [file,bytes] of originals)assert.deepEqual(readFileSync(file),bytes)
    for(let v=latest+1;v<15;v++)assert.equal(existsSync(path(v)),false)
  })
}
for(const corruption of ['bad SQLite','bad schema','bad snapshot']){
  test('newest library with '+corruption+' cannot be skipped or overwritten',async t=>{
    const {store,path}=tempStore(t)
    const {old}=historical(path(12),12)
    const file=path(14)
    if(corruption==='bad SQLite')writeFileSync(file,'corrupt')
    else{
      const db=new DatabaseSync(file)
      try{
        if(corruption==='bad schema')db.exec('CREATE TABLE unrelated(x INTEGER)')
        else{
          db.exec('CREATE TABLE snapshots(seq INTEGER PRIMARY KEY,revision TEXT NOT NULL,data BLOB NOT NULL)')
          db.prepare('INSERT INTO snapshots(revision,data) VALUES(?,?)').run(old.revision,gzipSync('{}'))
        }
      }finally{db.close()}
    }
    const bytes=readFileSync(file)
    await assert.rejects(store.read())
    await assert.rejects(store.save(old))
    assert.deepEqual(readFileSync(file),bytes)
  })
}
