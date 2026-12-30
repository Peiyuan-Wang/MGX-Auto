// A modal workspace keeps the current image viewer and its undo stack intact.
const studyUI=(()=>{
 const {metrics,columns,value,label,marks,report}=studyModel
 const panel=$('study'),form=$('stEdit'),detail=$('stDetail'),content=$('stContent')
 const bulk=$('stBulk')
 const palette=['#007d6a','#426db5','#b96423','#89489e','#b83e66','#537928','#1285a6','#936726','#5451a5','#964335']
 const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
 const num=v=>!Number.isFinite(v)?'—':v!==0&&Math.abs(v)<.0001?v.toExponential(3):String(+v.toFixed(5))
 const pval=p=>p==null?'—':p<.0001?p.toExponential(3):String(+p.toPrecision(5))
 const stamp=()=>new Date().toISOString()
 const showDate=d=>new Date(d).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
 const methods=Object.fromEntries(metrics.map(m=>[m.field,'parametric']))
 const opts={plot:'box',err:'sem',scatter:true,links:true}
 let savedCurrent=false,library=emptyStudy(),book=library.projects[0],revision=null,selected=new Set(),tab='list',editing=null,current=null,busy=false,exporting=false
 let layer='L1'
 const onLayer=s=>studyLayer(s.result)===layer
 const view=()=>studyModel.layerScope(book,layer)
 const key=studyIdentity
 const matched=()=>current&&book.samples.find(s=>key(s.result)===key(current))
 const color=id=>palette[book.groups.findIndex(g=>g.id===id)]
 const count=id=>book.samples.filter(s=>s.groupId===id).length
 const group=id=>book.groups.find(g=>g.id===id)
 const sample=id=>book.samples.find(s=>s.id===id)
 function sharedImage(samples){
  const seen=new Set()
  for(const row of samples)for(const hash of row.result.key.split(':')){
   if(seen.has(hash))return true
   seen.add(hash)
  }
  return false
 }
 const dot=g=>'<i class="stDot" style="background:'+color(g.id)+'"></i>'+esc(g.name)
 const scope=()=>({...book,layer,groups:book.groups.filter(g=>selected.has(g.id)),samples:book.samples.filter(s=>onLayer(s)&&selected.has(s.groupId))})
 const cell=(s,cls='')=>'<td class="'+cls+'">'+s+'</td>'
 const table=(headers,rows)=>'<div class="stScroll"><table class="stTable"><thead><tr>'+headers.map(t=>'<th>'+esc(t)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r+'</tr>').join('')+'</tbody></table></div>'
 function status(text='',error=false){
  $('stMsg').textContent=text;$('stMsg').classList.toggle('problem',error)
 }
 function resultHint(saved){
  savedCurrent=!!saved
  $('savePair').hidden=!current
  if(!current)return
  $('savePairLabel').textContent=saved?'已保存到 '+studyLayer(current)+' · '+book.name+' / '+group(saved.groupId).name+' · '+saved.name:'将本次 '+studyLayer(current)+' 结果加入实验组'
  $('pairHint').textContent=saved?'可查看统计，或更新这个样本的结果。':'保存全部明细，供跨样本比较。原图保留在本机。'
  $('assignPair').textContent=saved?'查看实验统计':'选择实验组并保存'
 }
 function setResult(r){current=r;layer=studyLayer(r);resultHint(null)}
 $('stLayer').onchange=e=>{
  layer=e.target.value
  opts.linkGroup=''
  status();render()
 }
 function syncButtons(){
  const ready=revision!==null&&!busy
  $('stAllExcel').disabled=!ready||exporting||!book.samples.some(onLayer)
  $('stExcel').disabled=!ready||exporting||!book.samples.some(s=>onLayer(s)&&selected.has(s.groupId))
  $('stNewGroup').disabled=!ready||book.groups.length>=10
  $('stAll').disabled=!ready||!book.groups.length
  for(const id of ['stLayer','stProject','stNewProject','stEditProject','stOptions','stBackup','stRestore','stUndo'])$(id).disabled=!ready
  $('stRefresh').disabled=busy
  $('stCancel').disabled=$('stRemove').disabled=busy
  $('stCommit').disabled=busy||(form.open&&!['group','project'].includes(editing?.kind)&&!$('stTarget').value)
  $('stClose').disabled=busy
  $('stGroups').inert=content.inert=busy
  $('stBulkForm').inert=busy
  syncBatch()
 }
 async function act(action){
  if(busy)return
  busy=true;syncButtons()
  try{await action()}
  catch(e){
   if(form.open)$('stEditError').textContent=e.message
   else if(bulk.open)$('stBulkError').textContent=e.message
   else status(e.message,true)
  }finally{busy=false;syncButtons()}
 }
 function setProject(id){
  book=library.projects.find(p=>p.id===id)||library.projects[0]
  selected=new Set(book.groups.map(g=>g.id))
  tab='list';opts.linkGroup=''
  syncSavedHint()
 }
 function accept(state){
  revision=state.revision;library=state.book
  outputOptions.update(library)
 }
 async function saveDefaults(mode,keys){
  const state=panel.open?{revision,book:library}:await studyStorage.load()
  const next={...state.book,outputDefaults:{...state.book.outputDefaults,[mode]:keys}}
  const saved=await studyStorage.save(state.revision,next)
  accept(saved)
  book=library.projects.find(p=>p.id===book.id)||library.projects[0]
  if(panel.open)status('已保存输出默认设置。')
 }
 $('stProject').onchange=e=>{setProject(e.target.value);render();status()}
 $('stNewProject').onclick=()=>edit('project')
 $('stEditProject').onclick=()=>edit('project',book)
 $('stSaveProject').onchange=e=>{
  const name=$('stSampleName').value
  setProject(e.target.value);render();edit('save',matched())
  if(!matched())$('stSampleName').value=name
 }
 async function loadLibrary(savePair=false){
  status('正在读取本机实验记录…')
  const state=await studyStorage.load()
  accept(state);setProject(book.id)
  status();render()
  if(savePair&&current)edit('save',matched())
 }
 function open(savePair=false){
  if(panel.open||busy)return
  tab='list';revision=null;selected.clear()
  panel.showModal();panel.scrollTop=0
  render();act(()=>loadLibrary(savePair))
 }
 $('openStudy').onclick=$('studyFromEditor').onclick=()=>open()
 $('assignPair').onclick=()=>{layer=studyLayer(current);open(!savedCurrent)}
 $('stLocation').textContent=connectedPage?'本机实验库':'浏览器实验库'
 $('stStorageTip').textContent=connectedPage?'保存在本机用户目录，重启后可继续。建议定期备份。':'仅限当前浏览器。清理网站数据前请备份，换电脑时可导入。'
 $('stRefresh').onclick=()=>act(()=>loadLibrary())
 $('stClose').onclick=()=>panel.close()
 panel.oncancel=form.oncancel=e=>{if(busy)e.preventDefault()}
 panel.onclose=()=>{outputOptions.reset('study');if(!$('editor').hidden)requestAnimationFrame(redraw)}
 function render(){
  $('stProject').replaceChildren(...library.projects.map(p=>new Option(p.name,p.id)))
  $('stProject').value=book.id
  $('stCount').textContent=book.groups.length+' / 10'
  const visible=view()
  $('stLayer').value=layer
  for(const option of $('stLayer').options){
   const n=book.samples.filter(s=>studyLayer(s.result)===option.value).length
   option.textContent=option.value+' · '+n+' 个样本'
  }
  $('stAllExcel').textContent='导出本项目 '+layer+' Excel'
  const available=studyModel.metricsFor(visible)
  if(tab!=='list'&&!available.some(m=>m.field===tab))tab='list'
  for(const b of $('stNav').querySelectorAll('button[data-tab]')){
   const metric=available.find(m=>m.field===b.dataset.tab)
   b.hidden=!metric&&b.dataset.tab!=='list'
   if(metric)b.textContent=metric.label
   b.setAttribute('aria-pressed',String(b.dataset.tab===tab))
  }
  const extra=available.filter(m=>m.key==='sam')
  $('stMetric').replaceChildren(new Option('更多指标 · SAM 与细胞',''),...extra.map(m=>new Option(label(m),m.field)))
  $('stMetric').value=extra.some(m=>m.field===tab)?tab:''
  $('stMetric').hidden=!extra.length
  $('stGroups').innerHTML=book.groups.map(g=>'<div class="stGroup"><label><input type="checkbox" data-group="'+g.id+'" '+(selected.has(g.id)?'checked':'')+'><span><b>'+dot(g)+'</b><small>'+layer+' '+visible.samples.filter(s=>s.groupId===g.id).length+' 个 · 共 '+count(g.id)+' / '+g.capacity+'</small></span></label><button class="stPlain" data-rename="'+g.id+'" aria-label="编辑 '+esc(g.name)+'">编辑</button></div>').join('')

  renderContent();syncButtons()
 }
 // Only offer expansion where at least one additional retained family exists.
 function canExpand({result:r}){
  return r.growthMode!=='all'&&Array.isArray(r.growth)&&r.size.filter(row=>row[5]>0).length>r.growth.length
 }
 function oldGrowthRows(b){
  return b.samples.filter(s=>!s.result.growthMode&&canExpand(s))
 }
 function growthCaption(r){
  if(r.files.length===1)return '单期，不适用'
  if(!r.growth)return '缺少边缘记录，请重新分析原图'
  if(!r.growth.length&&!r.parents.some(row=>row[1]!=null))return '暂无有效关联'
  return studyModel.growthLabel(r)+' · '+r.growth.length+' 个母细胞'
 }
 function renderContent(){
  const b=scope(),m=studyModel.metricsFor(view()).find(m=>m.field===tab)
  const add=current&&layer===studyLayer(current)&&!$('result').hidden?'<button id="stSaveNow">'+(matched()?'更新本次样本':'＋ 保存本次样本')+'</button>':''
  let html='<div class="stHead"><div><h3>'+layer+' · '+(m?label(m):'已选 '+b.groups.length+' 组 · '+b.samples.length+' 个样本')+'</h3><small>'+(m?m.note:'一个样本计为一次生物学重复。点击样本名查看明细，修改序号调整组内顺序。')+'</small></div>'
  if(m)html+='<select aria-label="检验方法" id="stMethod"><option value="parametric">参数检验 · Welch</option><option value="rank">非参数检验 · 秩检验</option></select>'
  else if(revision!==null){
   const canStart=$('editor').hidden&&($('pick').hidden===false||savedCurrent)
   html+='<div class="stActions">'+(layer==='L1'?'<button class="stLight" id="stBatchImport">批量分析原图</button>':'')+add+(canStart?'<button class="'+(add?'stLight':'')+'" id="stStart">＋ 分析新样本</button>':'')+'</div>'
  }
  html+='</div>'
  if(revision===null){content.innerHTML='';return}
  if(layer==='L2'&&!m)html+='<div class="stProjectionNote">L2 需逐个样本核对层间界面。可以批量管理、补算和导出已保存的 L2 结果。</div>'
  if(sharedImage(b.samples))html+='<div class="overlapNotice">所选样本共用了原图。每条样本都会单独计入，请核对独立重复，必要时分项目保存。</div>'
  if(!b.samples.length){
   const none=!book.groups.length,unselected=!b.groups.length&&!none
   html+='<section class="stBlank"><svg viewBox="0 0 100 68" fill="none" aria-hidden="true"><rect x="12" y="8" width="76" height="53" rx="10" fill="#e0f2eb"/><path d="M24 49H76" stroke="#66978f" stroke-width="2"/><path d="M33 45V28M50 45V19M67 45V33" stroke="#08776a" stroke-width="10"/></svg><h3>'+(none?'建立第一个实验组':unselected?'请选择实验组':'所选组还没有样本')+'</h3><p>'+(unselected?'勾选需要比较的组即可查看结果。':add?'把已完成的结果保存到实验组，即可查看原始明细和各项指标。':'完成图像分析后，在结果页选择实验组并保存。已有实验记录可从备份导入。')+'</p>'
   html+=none?'<button id="stFirst">＋ 新建实验组</button>':unselected?'<button id="stSelectAll">选择全部组</button>':'<button id="stReturn">返回分析</button>'
   html+='</section>'
  }else{
   if(m?.field==='meanRgr'){
    const old=oldGrowthRows(b)
    if(old.length)html+='<div id="stGrowthNotice"><div><b>'+old.length+' 对旧样本还有可用关联</b><small>可用已有面积和亲子关系补算，无需重新上传原图。确认前可查看变化。</small></div><button id="stRecalcGrowth">用已有关联补算</button></div>'
   }
   if(m)html+=analysis(b,m)
   else html+='<div class="stActions" id="stBatch"><label><input id="stBatchAll" type="checkbox">全选当前样本</label><span id="stBatchTotal" aria-live="polite"></span><button class="stLight" id="stBatchMove">批量换组</button><button class="stLight" id="stBatchRename">批量改名</button><button class="stLight" id="stBatchGrowth" hidden>按全部关联补算 RGR</button><button class="stLight" id="stBatchExcel">导出勾选样本 Excel</button><button id="stBatchDelete">批量删除</button></div>'
   html+=sampleTable(b,m)
  }
  content.innerHTML=html
  syncBatch()
  if(m)$('stMethod').value=methods[m.field]
  if($('stPlot')){$('stPlot').value=opts.plot;$('stErr').value=opts.err}
 }
 function sampleTable(b,m){
  const single=b.samples.every(s=>s.result.files.length===1)
  const shown=m?[m]:single?metrics.filter(v=>v.field==='meanSize'||v.key==='sam'&&v.time===0):metrics.slice(0,4)
  const heads=m?[label(m)]:single?shown.map(v=>v.field==='meanSize'?'平均面积 (µm²)':label(v).replace('0 h / 单期 ','')):['细胞面积 (µm²)','分裂比例 (%)','Asy','RGR (%/h)']
  const headers=['样本名称','实验组',...heads,...(single?[]:['asy / parents']),'最后更新','操作']
  if(!m)headers.unshift('选择','组内序号')
  const rows=b.groups.flatMap(g=>b.samples.filter(s=>s.groupId===g.id).map((s,i,rows)=>{
   const r=s.result
   const check=m?'':cell('<input type="checkbox" data-batch="'+s.id+'" aria-label="选择 '+esc(g.name)+' / '+esc(s.name)+'">','stCheck')
   const rank=m?'':cell('<input type="number" min="1" max="'+rows.length+'" value="'+(i+1)+'" data-rank="'+s.id+'" aria-label="组内序号 '+esc(s.name)+'">')
   return check+rank+cell('<button class="stPlain" data-detail="'+s.id+'">'+esc(s.name)+'</button>'+(r.files.length===1?'<small>单期</small>':'')+(r.provisional?'<small>批量自动候选</small>':'')+(r.poor?'<small>配准弱，需复核</small>':''),'stWrap')+cell(dot(g),'stWrap')+
    shown.map(k=>cell(num(value(s,k))+(m?.field==='meanRgr'?'<small>'+growthCaption(r)+'</small>':''))).join('')+(single?'':cell(r.files.length===1?'—':r.asy.length+' / '+r.parents.length))+cell(showDate(s.updatedAt))+
    cell('<button class="stPlain" data-edit="'+s.id+'">编辑 / 换组</button>')
  }))
  return '<section class="stPanel">'+(m?'<h3>逐样本结果</h3>':'')+table(headers,rows)+(single?'':'<p class="stNote">双后代按全部 asy 记录计入。无双后代时 Asy 留空。RGR 默认计入全部保留关联。仅逐组确认模式沿用原有纳入标准。没有有效关联时留空。</p>')+'</section>'
 }
 function analysis(b,m){
  const data=report(b,m,methods[m.field]),{groups,summaries,overall,pairs}=data
  const controls='<div class="stTools"><select id="stPlot" aria-label="图形类型"><option value="box">箱线图</option><option value="bar">柱状图</option></select><select aria-label="误差线" id="stErr" '+(opts.plot==='bar'?'':'hidden')+'><option value="sem">± SEM</option><option value="sd">± SD</option></select><label><input type="checkbox" id="stScatter" '+(opts.scatter?'checked':'')+'>样本散点</label><label><input type="checkbox" id="stLinks" '+(opts.links?'checked':'')+'>显著性连线</label></div>'
  const linkGroup=groups.some(g=>g.id===opts.linkGroup)?opts.linkGroup:''
  const reference=groups.length>3&&opts.links?'<select id="stReference" aria-label="显著性连线参照"><option value="">自动选择连线</option>'+groups.map(g=>'<option value="'+g.id+'" '+(linkGroup===g.id?'selected':'')+'>参照 · '+esc(g.name)+'</option>').join('')+'</select>':''
  const plot=reference+studyChart(data,m,{...opts,linkGroup},color,esc,num)
  const summary=table(['实验组','n','Mean','SD','SEM'],groups.map((g,i)=>{
   const s=summaries[i]
   return cell(dot(g),'stWrap')+cell(s.n)+[s.mean,s.sd,s.sem].map(v=>cell(num(v))).join('')
  }))
  let tests='<h3>组间检验</h3>'
  if(overall)tests+='<p class="stNote"><b>'+overall.name+'</b>　'+(overall.p==null?'无法计算':'P = '+pval(overall.p)+'　'+studyStats.stars(overall.p))+'<br>'+esc(overall.note)+'</p>'
  if(!pairs.length)tests+='<p class="stNote">请至少选择两组。每组至少需要两个有效重复。</p>'
  else{
   tests+='<p class="stNote">'+pairs[0].name+' · 双侧'+(groups.length>=3?'　两两比较采用 Holm 校正':'')+'</p>'
   tests+=table(['比较','P',...(groups.length>=3?['校正 P']:[]),'标记'],pairs.map(p=>cell(esc(groups[p.i].name)+' / '+esc(groups[p.j].name),'stWrap')+cell(pval(p.p))+(groups.length>=3?cell(pval(p.adjusted)):'')+cell('<em>'+esc(p.stars||'—')+'</em>')))
   tests+='<p class="stNote">'+[...new Set(pairs.filter(p=>p.p==null).map(p=>esc(p.note)))].join('，')+(pairs.some(p=>p.p==null)?'<br>':'')+marks+'</p>'
  }
  return '<div class="stAnalysis"><section class="stPanel">'+controls+'<div class="stChart">'+plot+'</div><small id="stTip">'+(opts.scatter?'每个点代表一个样本，点击查看原始数据。':'')+'</small><p class="stNote">'+(opts.plot==='box'?'箱体表示四分位距，中线为中位数，须线止于 1.5 倍四分位距内的最远观测值。':'柱高为组均值，误差线为 ± '+opts.err.toUpperCase()+'。')+'</p></section><div><section class="stPanel"><h3>组汇总</h3>'+summary+'<p class="stNote">n 为此项指标的有效样本数。少于两个时不计算 SD 和 SEM。</p></section><section class="stPanel">'+tests+'</section></div></div>'
 }
 function edit(kind,item){
  if(revision===null)return
  const project=kind==='project',isGroup=kind==='group'||project,saving=kind==='save'
  const counterpart=saving&&!item&&book.samples.find(s=>studyLayer(s.result)!==layer&&s.result.key===current.key)
  editing={kind,item}
  $('stEditTitle').textContent=project?(item?'编辑项目':'新建项目'):isGroup?(item?'编辑实验组':'新建实验组'):saving?(item?'更新已有样本':'保存本次分析'):'编辑样本与分组'
  if(!isGroup)$('stEditTitle').textContent+=' · '+layer
  $('stSaveProjectLabel').hidden=!saving
  $('stSaveProject').replaceChildren(...library.projects.map(p=>new Option(p.name,p.id)))
  $('stSaveProject').value=book.id
  $('stGroupCaption').textContent=project?'项目名称':'组名'
  $('stCapacity').value=kind==='group'&&item?item.capacity:12
  $('stCapacity').min=kind==='group'&&item?Math.max(1,count(item.id)):1
  $('stEditNote').textContent=project?(item?'本项目有 '+item.groups.length+' 个组和 '+item.samples.length+' 个样本。':'每个项目独立管理实验组与样本。新项目预设两个实验组，各可容纳 12 个样本。'):isGroup?(item?'本组两层共有 '+count(item.id)+' 条记录。':'每个项目最多可创建 10 个实验组。'):
    saving?((item?'原图已保存。更新会替换原分析明细，样本数不增加。\n':'')+current.files.join('　/　')+'\n'+studyModel.metricsFor({samples:[{result:current}]}).filter(m=>m.key!=='sam').map(m=>m.short+' '+num(value({result:current},m))+(m.unit?' '+m.unit:'')).join('　')):
    item.result.files.join('　/　')+'\n换组会自动更新两组的统计结果。'
  if(counterpart){
   const g=group(counterpart.groupId)
   $('stEditNote').textContent+='\n另一层已在「'+g.name+'」保存。新记录单独统计。'+(count(g.id)>=g.capacity?'该组容量已满，可先扩容，或选择其他组。':'')
  }
  $('stEditError').textContent=''
  $('stRemove').hidden=!item||saving||project&&library.projects.length===1
  $('stRemove').textContent=project?'删除项目':isGroup?'删除组':'删除样本'
  $('stSampleLabel').hidden=$('stTargetLabel').hidden=$('stSampleName').disabled=isGroup
  $('stSampleName').value=isGroup?'':saving&&customName?sampleTitle():item?.name??counterpart?.name??rawBatch.suggest(current)??sampleTitle()
  const choices=book.groups.map(g=>{
   const option=new Option(g.name+'（'+count(g.id)+' / '+g.capacity+'）',g.id)
   option.disabled=count(g.id)>=g.capacity&&item?.groupId!==g.id
   return option
  })
  if(book.groups.length<10)choices.push(new Option('＋ 新建实验组','new'))
  $('stTarget').replaceChildren(...choices)
  $('stTarget').value=item?.groupId||choices.find(o=>!o.disabled&&o.value===counterpart?.groupId)?.value||choices.find(o=>!o.disabled&&selected.has(o.value))?.value||choices.find(o=>!o.disabled)?.value||''
  if(saving&&item)$('stTarget').value=item.groupId
  $('stGroupName').value=isGroup&&item?item.name:''
  $('stCommit').textContent=saving&&item?'确认更新':'保存'
  toggleGroup()
  if(!form.open)form.showModal()
  const focus=$(isGroup?'stGroupName':'stSampleName');focus.focus();focus.select()
 }
 function toggleGroup(){
  const project=editing.kind==='project'
  const show=project||editing.kind==='group'||$('stTarget').value==='new'
  $('stCapacityLabel').hidden=$('stCapacity').disabled=!show||project
  $('stGroupLabel').hidden=$('stGroupName').disabled=!show
  $('stCommit').disabled=busy||(!show&&!$('stTarget').value)
  if(!show&&!$('stTarget').value)$('stEditError').textContent='所有实验组已满。L1 和 L2 各占一条记录，请先编辑组容量或整理已有样本。'
 }
 $('stTarget').onchange=toggleGroup
 $('stCancel').onclick=()=>form.close()
 $('stNewGroup').onclick=()=>edit('group')
 async function commit(next,message,showId,reset=false){
  const previous=book,oldSelected=selected
  const full=reset?next:{...library,projects:library.projects.map(p=>p.id===next.id?next:p)}
  const saved=await studyStorage.save(revision,full)
  accept(saved)
  if(reset)setProject(showId||previous.id)
  else book=library.projects.find(p=>p.id===next.id)
  selected=new Set(book.groups.filter(g=>reset||oldSelected.has(g.id)||g.id===showId||!previous.groups.some(v=>v.id===g.id)).map(g=>g.id))
  if(!selected.size&&book.groups.length)selected.add(book.groups[0].id)
  if(form.open)form.close()
  syncSavedHint()
  render();status(message)
 }
 function syncSavedHint(){
  const found=matched()
  resultHint(found&&sameStudyResult(current,found.result)?found:null)
 }
 $('stForm').onsubmit=e=>{
  e.preventDefault()
  act(async()=>{
   const {kind,item}=editing
   const next={...book,groups:book.groups.slice(),samples:book.samples.slice()}
   const name=$('stGroupName').value.trim()
   if(kind==='project'){
    const entry=item?{...item,name}:newStudyProject(name)
    const projects=item?library.projects.map(p=>p.id===item.id?entry:p):library.projects.concat(entry)
    return commit({...library,projects},'已保存项目「'+name+'」。',entry.id,true)
   }
   const capacity=$('stCapacity').valueAsNumber
   if(kind==='group'){
    const id=item?.id||crypto.randomUUID()
    if(item)next.groups=next.groups.map(g=>g.id===id?{id,name,capacity}:g)
    else next.groups.push({id,name,capacity})
    return commit(next,'已保存实验组「'+name+'」。',id)
   }
   let groupId=$('stTarget').value
   if(groupId==='new'){
    groupId=crypto.randomUUID()
    next.groups.push({id:groupId,name,capacity})
   }
   const time=stamp()
   const s={id:item?.id||crypto.randomUUID(),groupId,name:$('stSampleName').value.trim(),
    createdAt:item?.createdAt||time,updatedAt:time,result:kind==='save'?current:item.result}
   if(item){
    if(kind==='save'&&!sameStudyResult(item.result,current)&&
     !confirm('将替换 '+layer+' 层「'+item.name+'」的已有分析明细和统计结果，继续吗？'))return
    next.samples=next.samples.map(row=>row.id===s.id?s:row)
   }else next.samples.push(s)
   if(!item&&kind==='save'&&book.samples.some(other=>onLayer(other)&&other.result.key.split(':').some(k=>s.result.key.split(':').includes(k)))&&
    !confirm('这份原图也用于本项目的其他样本。两条记录会各算一次，可能重复计入相同材料。仍要保存到本项目吗？'))return
   await commit(next,'已保存 '+layer+'「'+s.name+'」。实验组和统计已更新。',groupId)
  })
 }
 $('stRemove').onclick=()=>act(async()=>{
  const {kind,item}=editing
  if(kind==='project'){
   if(library.projects.length===1||!confirm('删除项目「'+item.name+'」和其中的 '+item.groups.length+' 个实验组、'+item.samples.length+' 条记录，包括 L1 和 L2 的所有明细？原图与已下载文件不受影响。'))return
   return commit({...library,projects:library.projects.filter(p=>p.id!==item.id)},'已删除项目。下次保存前可恢复上一版。',null,true)
  }
  const isGroup=kind==='group',n=isGroup?count(item.id):0
  const prompt='删除'+(isGroup?'实验组':layer+' 样本')+'「'+item.name+'」'+(n?'及其中 L1 和 L2 共 '+n+' 条记录的所有明细':'')+'？原图与已下载文件不受影响。'
  if(!confirm(prompt))return
  const next={...book,samples:book.samples.filter(s=>(isGroup?s.groupId:s.id)!==item.id)}
  if(isGroup)next.groups=book.groups.filter(g=>g.id!==item.id)
  await commit(next,'已删除。需要撤回时，可在下次保存前点「恢复上一版」。')
 })
 function inspect(s,key='size'){
  const r=s.result
  $('stDetailName').textContent=studyLayer(r)+' · '+group(s.groupId).name+' / '+s.name
  const single=r.files.length===1
  const views=metrics.slice(0,4).filter(m=>Array.isArray(r[m.key])&&(!single||m.key==='size'))
  if(r.sam)views.push({key:'sam',note:'SAM 形态'})
  if(r.edges?.length)views.push({key:'edges',note:'这些外圈单后代可能缺少姐妹细胞，已移出 parents 表，不参与统计。'})
  const nav=views.map(m=>'<button data-data="'+m.key+'" class="'+(m.key===key?'':'stLight')+'">'+(m.key==='edges'?'边缘排除':m.key)+' · '+r[m.key].length+' 行</button>').join('')
  const rows=key==='sam'?[]:r[key].map(row=>row.map(v=>cell(typeof v==='number'?num(v):esc(v??'—'))).join(''))
  $('stDetailBody').innerHTML='<p>'+r.files.map(esc).join('　/　')+'<br>'+studyModel.metricsFor({samples:[s]}).filter(m=>m.key!=='sam').map(m=>label(m)+'　'+num(value(s,m))).join('　·　')+(single?'':'<br>生长速率 · '+growthCaption(r))+(r.provisional?'<br>批量自动候选，尚未复核选区、分割及亲子关联。':'')+(r.poor?'<br>配准弱，请核查手动关联。':'')+'</p><div class="stActions">'+nav+'</div><div class="stPanel">'+(key==='sam'?samTable(r.sam):table(single?['Label',...columns.size.slice(1,5)]:columns[key],rows)+'<p class="stNote">'+views.find(m=>m.key===key).note+' 数值显示到小数点后五位，Excel 保留原始精度。</p>')+'</div>'
  if(r.layerInfo){
   const header=['时点','投影深度 (µm)','投影厚度 (µm)','层间距中位数 (µm)','覆盖率 (%)','低置信比例 (%)','局部修正次数']
   const info=r.layerInfo.map((v,i)=>cell(single?'单期':i?'24 h':'0 h')+
    [v.depth,v.thickness,v.medianDepth,v.coverage*100,v.lowConfidence*100,v.corrections].map(x=>cell(num(x))).join(''))
   $('stDetailBody').querySelector('.stActions').insertAdjacentHTML('beforebegin',
    '<div class="stProjection">'+table(header,info)+'<small>层间距沿 L1 法线测量。覆盖率和低置信比例均以选区总像素数为分母。低置信比例不含未覆盖的点。</small></div>')
  }
  $('stDetailBody').onclick=e=>{const k=e.target.dataset.data;if(k)inspect(s,k)}
  if(!detail.open)detail.showModal()
 }
 $('stDetailClose').onclick=()=>detail.close()
 $('stAll').onclick=()=>{selected=new Set(book.groups.map(g=>g.id));status();render()}
 $('stGroups').onchange=e=>{
  const id=e.target.dataset.group
  if(e.target.checked)selected.add(id);else selected.delete(id)
  status();renderContent();syncButtons()
 }
 $('stGroups').onclick=e=>{const id=e.target.dataset.rename;if(id)edit('group',group(id))}
 $('stMetric').onchange=e=>{tab=e.target.value||'list';status();render()}
 $('stNav').onclick=e=>{
  if(!busy&&e.target.dataset.tab){tab=e.target.dataset.tab;status();render()}
 }
 content.onclick=e=>{
  const el=e.target.closest('button,[data-detail]')
  if(!el)return
  if(el.dataset.detail)inspect(sample(el.dataset.detail))
  if(el.dataset.edit)edit('sample',sample(el.dataset.edit))
  if(el.id==='stBatchImport')rawBatch.open({
   library:()=>book,layer,selected,save:async(next,id)=>commit(next,'已保存批量分析结果。',id)
  })
  if(el.id==='stRecalcGrowth')beginBatch('growth',oldGrowthRows(scope()))
  if(el.id==='stBatchGrowth')beginBatch('growth',checkedSamples().filter(canExpand))
  if(el.id==='stBatchMove')beginBatch('move')
  if(el.id==='stBatchRename')beginBatch('rename')
  if(el.id==='stBatchDelete')beginBatch('delete')
  if(el.id==='stBatchExcel'){
   const samples=checkedSamples()
   const groups=book.groups.filter(g=>samples.some(s=>s.groupId===g.id))
   exportExcel(false,{...book,layer,groups,samples})
  }
  if(el.id==='stFirst')edit('group')
  if(el.id==='stSelectAll')$('stAll').click()
  if(el.id==='stReturn')panel.close()
  if(el.id==='stStart'){
   if($('pick').hidden&&!layerUI.canLeave())return
   panel.close()
   if($('pick').hidden)resetHome()
   $('f0').focus()
   $('pick').scrollIntoView({block:'center'})
  }
  if(el.id==='stSaveNow')edit('save',matched())
 }
 content.onkeydown=e=>{
  if(e.key==='Enter'&&e.target.hasAttribute('data-rank')){e.preventDefault();e.target.blur();return}
  if(e.target.matches('circle[data-detail]')&&['Enter',' '].includes(e.key)){
   e.preventDefault();inspect(sample(e.target.dataset.detail))
  }
 }
 content.onfocusin=content.onpointerover=e=>{
  if(e.key==='Enter'&&e.target.hasAttribute('data-rank')){e.preventDefault();e.target.blur();return}
  if(e.target.matches('circle[data-detail]'))$('stTip').textContent=e.target.getAttribute('aria-label')
 }
 content.onchange=e=>{
  const {id,value,checked}=e.target
  if(id==='stBatchAll'||e.target.hasAttribute('data-batch')){
   if(id==='stBatchAll')for(const box of content.querySelectorAll('[data-batch]'))box.checked=checked
   return syncBatch()
  }
  if(e.target.dataset.rank){
   const s=sample(e.target.dataset.rank),rows=book.samples.filter(row=>onLayer(row)&&row.groupId===s.groupId)
   const pos=Number(value)-1
   if(!Number.isInteger(pos)||pos<0||pos>=rows.length){renderContent();return status('请填写组内有效序号。',true)}
   if(rows[pos]===s)return
   rows.splice(rows.indexOf(s),1);rows.splice(pos,0,s)
   let j=0
   const samples=book.samples.map(row=>onLayer(row)&&row.groupId===s.groupId?rows[j++]:row)
   return act(()=>commit({...book,samples},'已更新组内顺序。'))
  }
  if(id==='stReference')opts.linkGroup=value
  if(id==='stMethod')methods[tab]=value
  if(id==='stPlot')opts.plot=value
  if(id==='stErr')opts.err=value
  if(id==='stScatter')opts.scatter=checked
  if(id==='stLinks')opts.links=checked
  renderContent();$(id)?.focus({preventScroll:true})
 }
 function download(blob,suffix){
  const link=document.createElement('a')
  link.download='MGX-Auto-'+stamp().slice(0,19).replace(/[T:]/g,'-')+'-'+suffix
  link.href=URL.createObjectURL(blob)
  document.body.appendChild(link);link.click();link.remove()
  setTimeout(()=>URL.revokeObjectURL(link.href),60000)
 }
 $('stBackup').onclick=()=>{
  download(new Blob([JSON.stringify(library)],{type:'application/json'}),'实验记录.json')
  status('已生成所有项目的本地备份，包含原图文件名与统计明细。请妥善保存。')
 }
 $('stRestore').onclick=()=>$('stFile').click()
 $('stFile').onchange=e=>{
  const file=e.target.files[0];e.target.value=''
  if(!file)return
  act(async()=>{
   let next
   if(file.size>STUDY_BOOK_LIMIT)throw Error('备份文件过大。')
   try{next=validateStudy(JSON.parse(await file.text()))}catch(e){throw Error('无法导入备份。'+(e instanceof SyntaxError?'请使用本程序导出的 JSON 备份。':e.message))}
   if(!confirm('导入备份会替换整个实验库。当前有 '+library.projects.length+' 个项目，备份中有 '+next.projects.length+' 个项目。建议先备份当前记录。确定继续吗？'))return
   await commit(next,'已从备份恢复实验记录。',null,true)
  })
 }
 $('stUndo').onclick=()=>act(async()=>{
  const previous=await studyStorage.previous()
  if(!previous)throw Error('尚无上一版可恢复。')
  if(!confirm('将所有项目恢复到上次保存前的状态，共 '+previous.book.projects.length+' 个项目。确定继续吗？'))return
  await commit(previous.book,'已恢复上次保存前的实验记录。',null,true)
 })
 // The rendered list owns selection. Changing the group filter or reloading
 // clears all checks, so hidden samples cannot enter an edit or an export.
 function checkedSamples(){
  return Array.from(content.querySelectorAll('[data-batch]:checked'),el=>sample(el.dataset.batch))
 }
 function syncBatch(){
  if(!$('stBatchAll'))return
  const total=content.querySelectorAll('[data-batch]').length,n=checkedSamples().length
  $('stBatchGrowth').hidden=!checkedSamples().some(canExpand)
  $('stBatchAll').checked=n===total&&n>0
  $('stBatchAll').indeterminate=n>0&&n<total
  $('stBatchTotal').textContent='勾选 '+n+' / '+total+' 个'
  for(const b of $('stBatch').querySelectorAll('button'))b.disabled=!n||busy||(exporting&&b.id==='stBatchExcel')
 }
 let batch=null
 function beginBatch(kind,rows=checkedSamples()){
  if(!rows.length||busy)return
  batch={kind,rows}
  const moving=kind==='move',renaming=kind==='rename',growth=kind==='growth'
  $('stBulkMoveField').hidden=!moving
  $('stBulkRenameFields').hidden=!renaming
  $('stBulkStart').disabled=!renaming
  $('stBulkStart').value='1'
  $('stBulkPrefix').value=''
  $('stBulkName').value=''
  $('stBulkTitle').textContent=layer+' · '+({move:'批量换组',rename:'批量改名',delete:'批量删除',growth:'补算生长速率'})[kind]+' · '+rows.length+' 个样本'
  $('stBulkNote').textContent=growth?'按以下样本保存的全部亲子关系计算，含保留的自动关联和待查项。未关联、已解除及边缘排除格不计。只更新实验库中的 RGR，原始关系、其他指标和已下载的 ZIP 不变。':moving?'核对下方列表后提交。已在目标组的样本保持不变。':
    renaming?'按列表顺序连续编号。请核对预览后再保存。':'将删除以下样本和明细。原图与已下载文件不受影响。'
  if(moving){
   const choices=book.groups.map(g=>new Option(g.name+'（'+count(g.id)+' / '+g.capacity+'）',g.id))
   if(book.groups.length<10)choices.push(new Option('＋ 新建实验组','new'))
   $('stBulkTarget').replaceChildren(...choices)
   $('stBulkTarget').value=choices.find(o=>rows.some(s=>s.groupId!==o.value))?.value||choices[0].value
  }
  $('stBulkConfirm').textContent=growth?'确认关联并补算':moving?'确认换组':renaming?'确认改名':'确认删除'
  $('stBulkConfirm').classList.toggle('stDanger',kind==='delete')
  previewBatch()
  bulk.showModal()
  $(moving?'stBulkTarget':renaming?'stBulkPrefix':'stBulkCancel').focus()
 }
 function previewBatch(){
  const {kind,rows}=batch,moving=kind==='move',renaming=kind==='rename'
  if(kind==='growth'){
   const updates=new Map(),time=stamp()
   const preview=rows.map(s=>{
    const result=recalculateGrowth(s.result,'all')
    updates.set(s.id,{...s,updatedAt:time,result})
    return cell(esc(group(s.groupId).name),'stWrap')+cell(esc(s.name),'stWrap')+
     cell(s.result.growth.length+' → '+result.growth.length)+cell(num(value(s,metrics.find(m=>m.field==='meanRgr')))+' → '+num(result.meanRgr*100))
   })
   $('stBulkPreview').innerHTML=table(['实验组','样本','母细胞数','RGR (%/h)'],preview)
   $('stBulkError').textContent=''
   $('stBulkConfirm').disabled=false
   return {next:{...book,samples:book.samples.map(s=>updates.get(s.id)||s)},total:updates.size}
  }
  const target=$('stBulkTarget').value,newGroup=moving&&target==='new'
  $('stBulkGroupField').hidden=!newGroup
  const prefix=$('stBulkPrefix').value.trim(),start=$('stBulkStart').valueAsNumber
  const name=newGroup?$('stBulkName').value.trim():group(target)?.name
  const changed=new Map()
  const marked=new Set(rows.map(s=>s.id))
  const next={...book,groups:book.groups.slice()}
  const groupId=newGroup?crypto.randomUUID():target,time=stamp()
  let err=''
  if(newGroup){
   if(!name)err='请填写目标实验组的名称。'
   else if(book.groups.some(g=>g.name.normalize()===name.normalize()))err='该组名已存在，请直接选择已有组。'
   next.groups.push({id:groupId,name,capacity:Math.min(50,Math.max(12,rows.length))})
  }
  if(renaming){
   if(!prefix)err='请填写名称前缀。'
   else if(!$('stBulkStart').validity.valid)err='起始编号须为 1 至 999999 之间的整数。'
  }
  const rendered=rows.map((s,i)=>{
   const old=group(s.groupId)
   let result=cell(esc(old.name),'stWrap')+cell(esc(s.name),'stWrap')
   if(moving){
    if(s.groupId!==groupId)changed.set(s.id,{...s,groupId,updatedAt:time})
    result+=cell(s.groupId===groupId?'已在此组':esc(name||'待填写'),'stWrap')
   }else if(renaming){
    const renamed=prefix+'-'+String(start+i).padStart(2,'0')
    if(s.name!==renamed)changed.set(s.id,{...s,name:renamed,updatedAt:time})
    result+=cell(Number.isInteger(start)&&prefix?esc(renamed):'—','stWrap')
   }
   return result
  })
  const headers=['实验组','样本名称']
  if(kind==='delete')next.samples=book.samples.filter(s=>!marked.has(s.id))
  else{
   headers.push(moving?'目标组':'更新后')
   next.samples=book.samples.map(s=>changed.get(s.id)||s)
   if(!changed.size&&!err)err='所选样本无需修改。'
   if(moving&&!err&&next.samples.filter(s=>s.groupId===groupId).length>next.groups.find(g=>g.id===groupId).capacity)err='换组后将超过目标组容量，请先编辑组容量或减少勾选数量。'
   const names=new Set()
   for(const s of next.samples){
    if(err)break
    const key=s.groupId+'/'+studyLayer(s.result)+'/'+s.name.normalize()
    if(names.has(key))err='同组同层样本名「'+s.name+'」重复，请先调整名称。'
    if(s.name.length>60)err='样本名超过 60 个字符，请缩短前缀。'
    names.add(key)
   }
  }
  $('stBulkPreview').innerHTML=table(headers,rendered)
  $('stBulkError').textContent=err
  $('stBulkConfirm').disabled=!!err
  return err?null:{next,groupId:moving?groupId:null,total:kind==='delete'?rows.length:changed.size}
 }
 $('stBulkForm').oninput=previewBatch
 $('stBulkCancel').onclick=()=>bulk.close()
 bulk.oncancel=e=>{if(busy)e.preventDefault()}
 bulk.onclose=()=>{if(!bulk.open)batch=null}
 $('stBulkForm').onsubmit=e=>{
  e.preventDefault()
  act(async()=>{
   const plan=previewBatch()
   if(!plan)return
   const action=({move:'换组',rename:'改名',delete:'删除',growth:'补算生长速率'})[batch.kind]
   await commit(plan.next,plan.total+' 个样本已'+action+'。下次保存前可点「恢复上一版」撤回。',plan.groupId)
   bulk.close()
  })
 }
 function exportExcel(all,subset){
  if(exporting||busy)return
  const data=subset||(all?view():scope())
  if(!data.samples.length)return
  exporting=true;syncButtons()
  const source=URL.createObjectURL(new Blob([$('studyWorker').textContent],{type:'text/javascript'}))
  let writer
  function done(error,blob){
   writer?.terminate();URL.revokeObjectURL(source);exporting=false;syncButtons()
   if(error)status(error,true)
   else{download(blob,data.layer+'-实验统计.xlsx');status('已导出 '+data.layer+' · '+data.groups.length+' 组 '+data.samples.length+' 个样本，统计按导出范围计算。')}
  }
  try{
   status('正在导出实验记录与组间统计…')
   writer=new Worker(source)
   writer.onmessage=e=>done(e.data.error,e.data.blob)
   writer.onerror=()=>done('导出失败。请检查浏览器可用内存，或分组导出。')
   writer.postMessage({book:data,methods,options:outputOptions.study()})
  }catch(e){done(e.message)}
 }
 $('stExcel').onclick=()=>exportExcel(false)
 $('stAllExcel').onclick=()=>exportExcel(true)
 return {setResult,saveDefaults}
})()
