// The launcher has a new loopback origin on each run. Standalone HTML
// instead uses browser storage and never sends its database anywhere.
const studyStorage=(()=>{
  const failure='访问浏览器实验库失败。请检查存储权限和可用空间，或改用免安装版。'
  const damaged='浏览器中的实验记录无法读取，已保留原记录。请检查备份。'
  const conflict='另一窗口已更新实验记录。请重新读取后再保存，本次修改尚未写入。'
  let verifiedRevision
  function open(){
    return new Promise((resolve,reject)=>{
      let req
      try{req=indexedDB.open('mgx-auto-study',1)}
      catch{return reject(Error(failure))}
      req.onupgradeneeded=()=>req.result.createObjectStore('snapshots')
      req.onsuccess=()=>resolve(req.result)
      req.onerror=()=>reject(Error(failure))
    })
  }
  async function transact(key,input){
    const db=await open()
    try{
      return await new Promise((resolve,reject)=>{
        const tx=db.transaction('snapshots',input?'readwrite':'readonly',{durability:'strict'})
        const store=tx.objectStore('snapshots')
        let error=failure,result
        tx.oncomplete=()=>resolve(result)
        tx.onabort=()=>reject(Error(error))
        // Read and fork one generation atomically. Never mix a newer current
        // snapshot with a different generation's undo history.
        const versions=['v15-','v14-','v13-','v12-','']
        lookup(0)
        function lookup(i){
          const prefix=versions[i],req=store.get(prefix+'current')
          req.onsuccess=()=>{
            if(req.result===undefined&&i+1<versions.length)return lookup(i+1)
            if(key==='current'||req.result===undefined)return finish(req.result)
            const prior=store.get(prefix+'previous')
            prior.onsuccess=()=>finish(prior.result)
          }
        }
        function finish(current){
          if(current!==undefined&&(!current||typeof current.revision!=='string'||!current.revision||
             current.revision==='empty'||!(current.data instanceof Blob)||current.data.size>STUDY_BOOK_LIMIT)){
            error=damaged
            tx.abort()
            return
          }
          result=current
          if(!input)return
          if((current?current.revision:'empty')!==input.expected){
            error=conflict
            tx.abort()
            return
          }
          if(current)store.put(current,'v15-previous')
          else store.delete('v15-previous')
          store.put(input.snapshot,'v15-current')
        }
      })
    }finally{db.close()}
  }
  async function read(previous=false){
    if(connectedPage)return api(previous?'study/previous':'study')
    const row=await transact(previous?'previous':'current')
    if(!row)return previous?null:{revision:'empty',book:emptyStudy()}
    try{
      const book=validateStudy(JSON.parse(await row.data.text()))
      if(!previous)verifiedRevision=row.revision
      return {revision:row.revision,book}
    }catch{throw Error(damaged)}
  }
  async function save(revision,book){
    const clean=validateStudy(book)
    if(connectedPage)return api('study',{revision,book:clean})
    // Only fork a readable record. The readwrite transaction below still
    // compares revisions in case another tab saves while the Blob is read.
    if(revision!=='empty'&&revision!==verifiedRevision&&revision!==(await read()).revision)throw Error(conflict)
    // Blobs avoid browser limits on large structured-clone records.
    const snapshot={revision:crypto.randomUUID(),data:new Blob([JSON.stringify(clean)],{type:'application/json'})}
    if(snapshot.data.size>STUDY_BOOK_LIMIT)throw Error('实验库超过 256 MiB，未写入。请先备份已有结果。')
    await transact('current',{expected:revision,snapshot})
    verifiedRevision=snapshot.revision
    return {revision:snapshot.revision,book:clean}
  }
  return {load:()=>read(),previous:()=>read(true),save}
})()
