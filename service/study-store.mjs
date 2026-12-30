import { randomUUID } from 'node:crypto'
import { closeSync, lstatSync, mkdirSync, openSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import { ServiceError } from './inference.mjs'
import { emptyStudy, validateStudy, STUDY_BOOK_LIMIT } from './study-data.mjs'

// Allow for the API revision envelope in addition to the uncompressed book.
export const STUDY_LIMIT=STUDY_BOOK_LIMIT+4096

function encode(book){
  const text=JSON.stringify(book)
  if(Buffer.byteLength(text)>STUDY_BOOK_LIMIT)
    throw new ServiceError(413,'实验库超过 256 MiB，未写入。请先备份已有结果。')
  return gzipSync(text,{level:1})
}

// One revision check, insertion, and backup rotation in one transaction.
// Database location is independent of port and login.
export function createStudyStore(dir=join(homedir(),'.config','mgx-auto')){
  const path=join(dir,'study-v15.sqlite')
  const legacyPaths=['study-v14.sqlite','study-v13.sqlite','study-v12.sqlite','study.sqlite'].map(file=>join(dir,file))
  function hasTable(db){
    if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='snapshots'").get())return true
    // A rolled-back first save can leave an empty file. A nonempty schema
    // without snapshots is incompatible and must never be skipped or reused.
    if(db.prepare('SELECT 1 FROM sqlite_master LIMIT 1').get())throw Error()
    return false
  }
  // The first write forks the newest existing library. Its previous revision
  // must come from the same database, even if that revision doesn't exist.
  function current(db,previous,DatabaseSync){
    if(db?.prepare('SELECT 1 FROM snapshots LIMIT 1').get())return snapshot(db,previous)
    for(const legacy of legacyPaths){
      const stat=lstatSync(legacy,{throwIfNoEntry:false})
      if(!stat)continue
      if(!stat.isFile())throw Error()
      const old=new DatabaseSync(legacy,{readOnly:true,timeout:4000})
      try{
        old.exec('PRAGMA trusted_schema=OFF')
        if(!hasTable(old))continue
        if(old.prepare('SELECT 1 FROM snapshots LIMIT 1').get())return snapshot(old,previous)
      }finally{old.close()}
    }
    return snapshot(null,previous)
  }
  async function access(write,action){
    let DatabaseSync,db
    try{({DatabaseSync}=await import('node:sqlite'))}
    catch{throw new ServiceError(500,'当前 Node.js 不支持实验存储，请使用免安装版中自带的启动器。')}
    try{
      const stat=lstatSync(path,{throwIfNoEntry:false})
      if(!stat){
        if(!write)return action(null,DatabaseSync)
        mkdirSync(dir,{recursive:true,mode:0o700})
        try{closeSync(openSync(path,'wx',0o600))}
        catch(err){if(err.code!=='EEXIST')throw err}
      }
      if(!lstatSync(path).isFile())throw Error()
      db=new DatabaseSync(path,{timeout:4000})
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL')
      if(write){
        db.exec('BEGIN IMMEDIATE')
        if(!hasTable(db))db.exec('CREATE TABLE snapshots(seq INTEGER PRIMARY KEY,revision TEXT NOT NULL, data BLOB NOT NULL)')
      }else if(!hasTable(db)){
        return action(null,DatabaseSync) // A concurrent first save is still pending.
      }
      const result=action(db,DatabaseSync)
      if(write)db.exec('COMMIT')
      return result
    }catch(err){
      if(err instanceof ServiceError)throw err
      throw new ServiceError(500,write?'未能保存实验记录，请检查本机磁盘空间及目录权限。':'无法读取实验库，请检查本机实验库及目录权限。')
    }finally{
      db?.close() // Rolls back an uncommitted transaction.
    }
  }
  function snapshot(db,previous){
    const row=db?.prepare('SELECT revision,data FROM snapshots ORDER BY seq DESC LIMIT 1 OFFSET ?').get(previous?1:0)
    if(!row)return previous?null:{revision:'empty',book:emptyStudy()}
    try{
      if(typeof row.revision!=='string'||!row.revision||row.revision==='empty')throw Error()
      const text=gunzipSync(row.data,{maxOutputLength:STUDY_BOOK_LIMIT}).toString('utf8')
      return {revision:row.revision,book:validateStudy(JSON.parse(text))}
    }catch{
      throw new ServiceError(500,'实验记录损坏或与本版不兼容，已保留原文件。请检查实验备份。')
    }
  }
  function read(previous=false){return access(false,(db,DatabaseSync)=>current(db,previous,DatabaseSync))}
  function save(input){
    if(!input||typeof input.revision!=='string'||!Object.hasOwn(input,'book')||Object.keys(input).length!==2)
      throw new ServiceError(400,'实验记录缺少有效版本或含有额外字段。请重新读取后再试。')
    let book
    try{book=validateStudy(input.book)}catch(err){throw new ServiceError(400,err.message)}
    const data=encode(book)
    return access(true,(db,DatabaseSync)=>{
      const before=current(db,false,DatabaseSync)
      if(before.revision!==input.revision)
        throw new ServiceError(409,'另一窗口已更新实验记录。请重新读取后再保存，本次修改尚未写入。')
      if(before.revision!=='empty'&&!db.prepare('SELECT 1 FROM snapshots LIMIT 1').get())
        db.prepare('INSERT INTO snapshots(revision,data) VALUES(?,?)').run(before.revision,encode(before.book))
      const revision=randomUUID()
      db.prepare('INSERT INTO snapshots(revision,data) VALUES(?,?)').run(revision,data)
      db.exec('DELETE FROM snapshots WHERE seq < (SELECT MAX(seq)-1 FROM snapshots)')
      return {revision,book}
    })
  }
  return {read,save}
}
