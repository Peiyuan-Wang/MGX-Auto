import { randomUUID } from 'node:crypto'
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { ServiceError } from './inference.mjs'
import { emptyRubricBook, validateRubricBook } from './rubric-book.mjs'

function envelope(data){
  return data && typeof data==='object' && !Array.isArray(data) && Object.keys(data).length===2 &&
    Object.hasOwn(data,'book') && Object.hasOwn(data,'revision') && typeof data.revision==='string' &&
    /^(?:empty|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(data.revision)
}

// The service listens on a new port at every launch. Store only the criteria
// in the OS user's private directory, independently of login and image data.
export function createRubricStore(dir=join(homedir(),'.config','mgx-auto')) {
  const file=join(dir,'rubrics.json')
  function read(){
    try{
      const stat=lstatSync(file,{throwIfNoEntry:false})
      if(!stat)return {revision:'empty',book:emptyRubricBook()}
      if(!stat.isFile()||stat.size>96*1024)throw Error()
      const saved=JSON.parse(readFileSync(file,'utf8'))
      if(!envelope(saved)||saved.revision==='empty')throw Error()
      return {revision:saved.revision,book:validateRubricBook(saved.book)}
    }catch{
      throw new ServiceError(500,'无法读取本机规则，原文件已保留。请检查 rubrics.json 的格式和读取权限。')
    }
  }
  function save(input){
    if(!envelope(input))throw new ServiceError(400,'规则数据缺少有效版本或含有额外字段。请重新读取规则。')
    let book
    try{book=validateRubricBook(input.book)}catch(err){throw new ServiceError(400,err.message)}
    const saved={revision:randomUUID(),book}
    const tmp=join(dir,'.rubrics-'+saved.revision+'.tmp')
    const lock=join(dir,'.rubrics-'+input.revision+'.lock')
    let locked=false,temporary=false
    try{
      mkdirSync(dir,{recursive:true,mode:0o700})
      // Finish writing the private copy before taking the per-revision lock.
      // Only the revision check + atomic replacement serialize across launches.
      const fd=openSync(tmp,'wx',0o600)
      temporary=true
      try{
        writeFileSync(fd,JSON.stringify(saved))
        fsyncSync(fd)
      }finally{closeSync(fd)}
      try{
        mkdirSync(lock,{mode:0o700})
        locked=true
      }catch(err){
        if(err.code==='EEXIST')throw new ServiceError(409,'另一窗口正在保存规则。请保留本次编辑，重新读取后再试。')
        throw err
      }
      if(read().revision!==input.revision)
        throw new ServiceError(409,'另一窗口已更新规则，本次编辑未覆盖它。请先备份本次编辑，再重新读取规则。')
      renameSync(tmp,file)
      temporary=false
      return saved
    }catch(err){
      if(err instanceof ServiceError)throw err
      throw new ServiceError(500,'未能保存本机规则。请检查配置目录的写入权限和磁盘空间。')
    }finally{
      if(locked)try{rmdirSync(lock)}catch{}
      if(temporary)try{unlinkSync(tmp)}catch{}
    }
  }
  return {read,save}
}
