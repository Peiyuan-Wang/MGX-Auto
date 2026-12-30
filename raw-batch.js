// Independent, serial workers keep the live editor and each pair isolated.
// Retain compressed candidates for review, never whole Z stacks or live workers.
const rawBatch=(()=>{
 const dialog=$('rawQueue'),body=$('rawRows'),settings=['xy','z','radius','order']
 const items=[],pool=[]
 let host,busy=false,abort=null,stopped=false,reviewing=null
 const picked=()=>items.filter(r=>r.result&&r.keep)
 const complete=r=>!!(r.early&&r.late)
 const key=studyIdentity
 const saved=r=>r.result&&host.library().samples.find(s=>key(s.result)===key(r.result))
 const exact=r=>sameStudyResult(saved(r)?.result,r.result)
 for(const id of settings){
  const label=$(id).parentNode.cloneNode(true)
  label.querySelector('input,select').id='raw-'+id
  $('rawOptions').append(label)
 }
 function message(text='',error=false){
  $('rawMessage').textContent=text
  $('rawMessage').classList.toggle('problem',error)
 }
 function sync(){
  const n=items.filter(r=>r.result).length,keep=picked().length,ready=items.filter(r=>!r.result&&complete(r)).length
  $('rawCount').textContent='已完成 '+n+' / '+items.length+' 对　·　已选 '+keep+' 对'
  $('rawAll').disabled=busy||!n
  $('rawAll').checked=!!n&&keep===n
  $('rawAll').indeterminate=!!keep&&keep<n
  $('rawSettings').inert=body.inert=busy
  for(const id of ['rawPick','rawOutputs','rawGroup','rawNewName','rawClose','rawAdd'])$(id).disabled=busy
  $('rawClear').disabled=busy||!pool.length&&!items.length
  $('rawStop').hidden=!abort
  $('rawZip').disabled=busy||!keep
  $('rawSave').disabled=busy||!keep||!$('rawGroup').value
  $('rawNewName').hidden=$('rawGroup').value!=='new'
  $('rawRun').disabled=busy||!ready
  $('rawRun').textContent=ready?'分析 '+ready+' 对原图':'开始批量分析'
 }
 function groups(preferred){
  const book=host.library(),choices=book.groups.map(g=>{
   const n=book.samples.filter(s=>s.groupId===g.id).length
   const option=new Option(g.name+'（'+n+' / '+g.capacity+'）',g.id)
   option.disabled=n>=g.capacity
   return option
  })
  if(choices.length<10)choices.push(new Option('＋ 新建实验组','new'))
  const valid=choices.filter(o=>!o.disabled)
  $('rawGroup').replaceChildren(...choices)
  $('rawGroup').value=(valid.find(o=>o.value===preferred)||valid.find(o=>host.selected.has(o.value))||valid[0])?.value||''
 }
 function state(r){
  if(!r.result)return r.error||(!complete(r)?'请补全配对':r.text||'等待分析')
  const a=r.result,previous=saved(r)
  const status=(a.provisional?'自动候选':'已单独导出')+(previous?(exact(r)?' · 已保存':r.edited?' · 尚未替换旧记录':' · 库中已有此对'):'')
  const rate=a.growth.length?'RGR '+a.growth.length+' 个母细胞':'无符合条件的关联，RGR 留空'
  return status+' · '+a.size.length+' / '+a.parents.length+' 格'+(a.edges.length?'，排除 '+a.edges.length+' 格':'')+
   (a.poor?' · 配准弱':'')+(r.warning?' · '+r.warning:'')+' · '+rate+(a.growthMode==='manual'?'（仅逐组确认）':'')
 }
 function drawRow(r,i){
  const tr=body.rows[i]||body.insertRow()
  tr.replaceChildren()
  const checkbox=document.createElement('input')
  checkbox.type='checkbox';checkbox.checked=!!r.keep;checkbox.disabled=!r.result
  checkbox.dataset.keep='';checkbox.setAttribute('aria-label','选择结果 '+(i+1))
  checkbox.onchange=()=>{r.keep=checkbox.checked;sync()}
  tr.insertCell().append(checkbox)
  const name=document.createElement('input')
  name.dataset.name='';name.maxLength=60;name.value=r.name;name.setAttribute('aria-label','样本名称 '+(i+1))
  name.oninput=()=>{r.name=name.value;r.auto=false}
  tr.insertCell().append(name)
  for(const slot of ['early','late']){
   const select=document.createElement('select')
   select.dataset.slot=slot;select.setAttribute('aria-label',(slot==='early'?'0 h ':'24 h ')+(i+1))
   select.add(new Option('请选择',''))
   pool.forEach((file,index)=>select.add(new Option((index+1)+' · '+file.name,String(index))))
   select.value=r[slot]?String(pool.indexOf(r[slot])):''
   select.disabled=!!r.result
   select.title=r[slot]?.name||''
   select.onchange=()=>{
    const file=pool[select.value]||null
    if(file){
     for(const other of items)for(const field of ['early','late'])if(other[field]===file){
      if(other.result){message('此文件已有结果，请先移除该结果。',true);render();return}
      other[field]=r[slot];other.auto=false;other.error=''
     }
    }
    r[slot]=file;r.auto=false;r.error='';message();render()
   }
   tr.insertCell().append(select)
  }
  const status=tr.insertCell()
  status.textContent=state(r);status.className=r.error?'problem':r.result?'rawReady':''
  const actions=tr.insertCell()
  function add(label,id,fn){
   const b=document.createElement('button')
   b.textContent=label;b.dataset[id]='';b.onclick=fn;actions.append(b)
  }
  if(r.result){
   add(r.edited?'从头分析':'复核','review',()=>review(r))
   add('预览','preview',()=>preview(r))
  }
  else if(r.error&&complete(r))add('单独打开','retry',()=>review(r))
  if(r.result)add('下载','download',()=>{download(r.archive,filename(r,i));r.downloaded=true})
  if(!r.result)add('互换','swap',()=>{[r.early,r.late]=[r.late,r.early];r.auto=false;r.error='';render()})
  add('移除','remove',()=>{
   if(r.result&&!confirm('从队列中移除此结果？已保存的样本与原图不受影响。'))return
   items.splice(i,1);render()
  })
 }
 function render(){
  body.replaceChildren()
  items.forEach(drawRow)
  sync()
 }
 function open(context){
  host=context;groups();render();dialog.showModal()
 }
 $('rawClose').onclick=()=>dialog.close()
 dialog.oncancel=e=>{if(busy)e.preventDefault()}
 $('rawPick').onclick=()=>$('rawFiles').click()
 $('rawFiles').onchange=e=>{
  const selected=Array.from(e.target.files)
  e.target.value=''
  if(!selected.length)return
  if(selected.some(f=>!/[.](?:tiff?|czi)$/i.test(f.name)))return message('请选择 TIFF 或 CZI 原图。',true)
  if(pool.length+selected.length>180)return message('单次队列最多放入 180 份原图。可分批下载后清空队列。',true)
  pool.push(...selected)
  // When the two time points are chosen separately, only reconsider untouched
  // incomplete rows. Never change a manual or already completed pairing.
  const pending=items.filter(r=>r.auto&&!complete(r))
  const pairs=pairRawFiles([...pending.map(r=>r.early||r.late),...selected])
  for(const r of pending)items.splice(items.indexOf(r),1)
  for(const pair of pairs)items.push({...pair,auto:true,name:pair.name.slice(0,60)})
  message(pairs.some(r=>!complete(r))?'部分文件无法唯一配对。可从下拉框调整，已用文件会与当前槽位互换。未配齐的行将跳过。':'请检查每行的 0 h 和 24 h 方向，确认后开始分析。')
  render()
 }
 $('rawAdd').onclick=()=>{
  items.push({name:'样本 '+(items.length+1),early:null,late:null})
  render();body.rows[items.length-1].scrollIntoView({block:'nearest'})
 }
 $('rawClear').onclick=()=>{
  if(!confirm('清空本页的队列和临时结果？已保存的实验记录和原图不受影响。'))return
  items.length=pool.length=0;reviewing=null
  $('rawProgress').textContent='';message();render()
 }
 $('rawAll').onchange=e=>{for(const r of items)r.keep=!!r.result&&e.target.checked;render()}
 $('rawGroup').onchange=sync
 async function locked(fn){
  if(busy)return
  busy=true;message();sync()
  try{await fn()}catch(e){message(e.message||'操作失败，请检查文件。',true)}
  finally{busy=false;abort=null;render()}
 }
 function createWorker(id){
  const url=URL.createObjectURL(new Blob([$(id).textContent],{type:'text/javascript'}))
  try{return new Worker(url)}finally{URL.revokeObjectURL(url)}
 }
 function call(w,payload,onProgress){
  return new Promise((resolve,reject)=>{
   if(onProgress)abort=()=>{stopped=true;reject(Error('已停止，可继续分析。'))}
   w.onerror=e=>reject(Error(e.message||'计算中断，请检查文件或内存。'))
   w.onmessage=({data})=>{
    if('progress' in data)return onProgress(data)
    if(data.error)reject(Error(data.error))
    else resolve(data.answer??data.blob)
   }
   w.postMessage(payload)
  })
 }
 async function processPair(r,progress){
  const w=createWorker('engine')
  try{
   const send=(cmd,params)=>call(w,{cmd,...params},progress)
   const {frames}=await send('prepare',{files:[r.early,r.late],opt:r.opt})
   const views=frames.map(f=>({...f,proposal:f.poly,paint:[],localNoise:null}))
   r.warning=orientationWarnings(views).join(' ')
   const state=await send('segment',{frames:views.map(({poly})=>({poly,labels:null}))})
   const data=exportPayload(views,{...state,overrides:{},agentLinks:{},edits:[0,0]})
   const {archive,study,preview}=await send('save',{...data,growthMode:'all',provisional:true,sampleName:r.name.trim(),outputs:await outputOptions.files('pair')})
   r.result=study;r.archive=archive;r.preview=preview;r.keep=true
   // The editor needs the original stacks for projection changes. Only cache the
   // automatic segmentation and tracking, in the tab, with an exact input key.
   try{
    const compress=data=>new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('gzip'))).blob()
    const details=await compress(JSON.stringify(state,(k,v)=>k==='labels'?undefined:v))
    const labels=await Promise.all(state.cells.map(c=>compress(c.labels)))
    r.cache={key:study.key,opt:r.opt,polys:views.map(f=>f.poly),details,labels}
   }catch{r.cache=null} // If memory is tight, use the normal segmentation path.
  }finally{w.terminate()}
 }
 $('rawStop').onclick=()=>abort?.()
 $('rawRun').onclick=()=>locked(async()=>{
  stopped=false
  const opt={}
  for(const id of settings){
   const input=$('raw-'+id)
   if(!input.checkValidity()){$('rawSettings').open=true;throw Error('请检查批量图像设置的取值范围。')}
   opt[id]=id==='order'?input.value:Number(input.value)
  }
  const todo=items.filter(r=>!r.result&&complete(r))
  for(const [i,r] of todo.entries()){
   r.error='';r.opt=opt
   const tr=body.rows[items.indexOf(r)]
   const progress=({text})=>{
    $('rawProgress').textContent=(i+1)+' / '+todo.length+'　'+r.name+' · '+text
    tr.cells[4].textContent=text
   }
   try{
    const work=processPair(r,progress)
    sync()
    await work
   }catch(e){r.error='分析失败 · '+(e.message||'读取失败。')}
   drawRow(r,items.indexOf(r));sync()
   if(stopped)break
  }
  const errors=todo.filter(r=>r.error).length,incomplete=items.filter(r=>!complete(r)).length
  $('rawProgress').textContent=(stopped?'已停止':'本轮完成')+' · 成功 '+todo.filter(r=>r.result).length+' 对'+
   (errors&&!stopped?'，失败 '+errors+' 对，检查文件后可重试':'')+(incomplete?'，跳过未配对 '+incomplete+' 行':'')
 })
 function preview(r){
  const image=$('rawQC'),modal=$('rawView')
  $('rawViewTitle').textContent=r.name+' · '+state(r)
  image.src=URL.createObjectURL(r.preview)
  modal.onclose=()=>{URL.revokeObjectURL(image.src);image.removeAttribute('src')}
  $('rawViewClose').onclick=()=>modal.close()
  modal.showModal();modal.scrollTop=0
 }
 function review(r){
  if(job)return
  if((r.edited||frames.length||files.some(Boolean))&&!confirm('将从原图重新开始，替换当前样本所有层的编辑进度。已导出的队列结果会保留到下一次导出，继续吗？'))return
  dialog.close();$('study').close();resetHome()
  reviewing=r
  setAnalysisMode('pair');load(0,r.early);load(1,r.late)
  $('sampleName').value=r.name;customName=true
  for(const id of settings)$(id).value=r.opt[id]||''
  $('run').click()
 }
 function record(output){
  if(output.study?.files.length!==2||studyLayer(output.study)!=='L1')return
  // A pair reopened through the single-file picker has new File objects.
  // Match hashes in acquisition order so a reversed pair never inherits edits.
  const direct=reviewing&&reviewing.early===files[0]&&reviewing.late===files[1]?reviewing:null
  const matches=items.filter(r=>r.result?.key===output.study.key)
  // Preserve any separately edited duplicate, including its archive.
  const rows=items.filter(r=>r===direct||matches.includes(r)&&(!r.edited||!direct&&matches.length===1))
  if(!rows.length)return
  for(const r of rows){
   Object.assign(r,{cache:null,result:output.study,archive:output.archive,preview:output.preview,
    edited:true,downloaded:false,keep:r===direct||r.keep,error:'',warning:''})
  }
  message('队列已同步「'+rows[0].name+'」的最新导出和 RGR。已保存的样本请在单样本结果页确认更新。')
 }
 function suggest(result){return items.find(r=>r.result===result)?.name}
 function filename(r,i){
  return String(i+1).padStart(2,'0')+'-'+(r.name.trim().replace(/[\\/:*?"<>|\x00-\x1f]/g,'_')||'sample')+
   (r.edited?'-MGX-Auto.zip':'-自动候选.zip')
 }
 function download(blob,name){
  const link=document.createElement('a')
  link.download=name;link.href=URL.createObjectURL(blob);link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),60000)
 }
 $('rawZip').onclick=()=>locked(async()=>{
  const archives=picked().map((r,i)=>[filename(r,i),r.archive])
  if(archives.reduce((n,[,a])=>n+a.size,0)>3500000000)throw Error('合并包超过 3.5 GB，请分批勾选下载。')
  const w=createWorker('studyWorker')
  message('正在打包 '+archives.length+' 对结果…')
  try{download(await call(w,{archives}),'MGX-Auto-0.15.1-批量结果.zip');for(const r of picked())r.downloaded=true;message('已生成 '+archives.length+' 对结果的压缩包。')}
  finally{w.terminate()}
 })
 $('rawSave').onclick=()=>locked(async()=>{
  const book=host.library(),next={...book,groups:book.groups.slice(),samples:book.samples.slice()}
  let groupId=$('rawGroup').value
  if(groupId==='new'){
   groupId=crypto.randomUUID()
   next.groups.push({id:groupId,capacity:12,name:$('rawNewName').value.trim()})
  }
  const time=new Date().toISOString(),seen=new Set(book.samples.map(s=>key(s.result))),skipped=[],added=[]
  for(const r of picked()){
   if(seen.has(key(r.result))){skipped.push(r.name);continue}
   seen.add(key(r.result));added.push(r)
   next.samples.push({id:crypto.randomUUID(),groupId,name:r.name.trim(),createdAt:time,updatedAt:time,result:r.result})
  }
  const skipNote=skipped.length?'已跳过重复原图 '+skipped.join('、')+'。':''
  if(!added.length)return message(skipNote+'已有记录请在单样本结果页更新。')
  if($('rawGroup').value==='new')next.groups.at(-1).capacity=Math.min(50,Math.max(12,added.length))
  validateStudy({version:2,projects:[next]})
  const auto=added.filter(r=>r.result.provisional).length
  const manual=added.filter(r=>r.result.growthMode==='manual').length
  const valid=added.filter(r=>r.result.growth.length).length
  const msg='保存 '+added.length+' 对样本至「'+book.name+' / '+next.groups.find(g=>g.id===groupId).name+'」？'+
   '\n保存即接受当前有效关联。细胞大小、分裂比例、Asy 和 RGR 一起纳入统计。'+
   (manual<added.length?'\n'+(added.length-manual)+' 对按全部有效关联计算 RGR，包括待核查的关联。':'')+
   (manual?'\n'+manual+' 对沿用单样本导出设置，仅逐组人工确认的关联计入 RGR。':'')+
   (auto?'\n其中 '+auto+' 对保留自动候选标记，未逐格人工确认。':'')+
   (valid<added.length?'\n'+(added.length-valid)+' 对没有符合条件的关联，RGR 留空。':'')+(skipNote?'\n'+skipNote:'')
  if(!confirm(msg))return
  await host.save(next,groupId)
  groups(groupId);$('rawNewName').value=''
  message('已保存 '+added.length+' 对样本。'+skipNote)
 })
 window.addEventListener('beforeunload',e=>{
  if(!busy&&!items.some(r=>r.result&&!r.downloaded))return
  e.preventDefault();e.returnValue=true
 })
 function candidate(){
  return reviewing&&items.includes(reviewing)&&reviewing.early===files[0]&&reviewing.late===files[1]?reviewing.cache:null
 }
 return {open,record,suggest,candidate}
})()
