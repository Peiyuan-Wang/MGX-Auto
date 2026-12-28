// Never persist a case, image, account or temporary note in the rule book.
const rubricKey='mgx-auto.rubrics.v1'
let savedBook=emptyRubricBook(),bookRevision='empty',bookReady=false,bookFault='',sessionOnly=false
let editingBook=null,editingScope='global',ruleTarget=null,bookSaving=false
const ruleHints={
 global:['用于每次 AI 复核，与当前步骤的标准一起生效。','如果证据图不足以看清关键边界，请交给人工，并指出应检查的区域。'],
 sam:['用于判断 SAM 边界、表面方向和层序。','以连续穹顶和周围沟谷为界。若右侧过渡区不清晰，不要直接扩大选区。'],
 noise:['用于比较去噪前后的投影，核对突出信号是否遮挡细胞壁。','只有亮斑脱离连续表面、去噪后能看清原先被挡住的壁时，才建议去除。'],
 segmentation:['用于细胞分割。亲子复核中若建议重分割，也须满足这里的标准。','拆分前要看到连续的内壁，且两端接到外壁。不要仅因面积偏大就拆分。'],
 lineage:['用于两期亲子关系与分裂判断。涉及分割改动时还会检查分割规则。','两个后代之间应有清晰新壁，且与邻格的位置关系一致。只看重叠面积不能确认分裂。']
}
const rulePaths={
 global:'M4 5h3m4 0h9M4 12h9m4 0h3M4 19h3m4 0h9M9 3a2 2 0 1 0 .01 0M15 10a2 2 0 1 0 .01 0M9 17a2 2 0 1 0 .01 0',
 sam:'M3 8V4h4m10 0h4v4M3 16v4h4m10 0h4v-4M6 14C7 5 18 5 18 14Q12 19 6 14Z',
 noise:'M2 14h4l3-9 5 14 3-9 2 4h3',
 segmentation:'M12 2 21 7v10l-9 5-9-5V7ZM3 7l9 5 9-5M12 12v10',
 lineage:'M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4'
}
const activeCount=scope=>scope.rules.filter(v=>v.enabled&&v.text.trim()).length
const checkNames={pass:'通过',fail:'未通过',uncertain:'证据不足'}
const editingChanged=()=>JSON.stringify(editingBook)!==JSON.stringify(savedBook)||$('caseRule').value!==(ruleTarget?.oneRule||'')
function rubricFor(c,book=savedBook,extra=c.oneRule||''){
 return stageRubric(book,c.stage,extra,c.packet?.candidates.some(v=>isCellEdit(v.id))??c.answer?.includesCells??false)
}
function rubricText(r){
 const mode=!r.allowEdits?'只判断，不建议修改':!r.allowCellEdits?'可建议修改关系，不改分割':'可提出修改建议，须人工确认'
 return [mode,...r.rules.map(v=>v.id+' · '+rubricNames[v.scope]+'　'+v.text)].join('\n')
}
function rubricResults(r){
 return r?.result.rubric_checks?.map(c=>c.id+' · '+checkNames[c.status]+'　'+c.note).join('\n')||''
}
function showChecks(r){
 const items=r?.result.rubric_checks||[]
 $('ruleChecks').hidden=!items.length
 $('ruleChecks').replaceChildren(...items.map((v,i)=>{
  const box=document.createElement('div'),head=document.createElement('b'),note=document.createElement('span')
  box.className=v.status;head.textContent=v.id+' · '+checkNames[v.status]+'　'+r.rubric.rules[i].text
  note.textContent=v.note;box.append(head,note);return box
 }))
}
function ruleBar(){
 const c=currentCase
 $('reviewRubric').disabled=!!reviewBusy||bookSaving
 if(!bookReady){$('activeRules').textContent=bookFault||'正在读取判断规则…';return}
 if(!c){$('activeRules').textContent='为不同步骤设置 AI 判断标准';return}
 const r=rubricFor(c)
 const types=[...new Set(batch().map(q=>q.stage))]
 $('activeRules').textContent=rubricNames[c.stage]+'　·　'+(r.rules.length?'已启用 '+r.rules.length+' 条标准':'仅用内置提示词')+'　·　'+
   (!r.allowEdits?'只判断，不改动':!r.allowCellEdits?'不可修改分割':'修改需人工确认')+
   (types.length>1?'　｜　批量按步骤分别使用规则':'')
}
function ruleHome(){
 const n=Object.values(savedBook.scopes).reduce((sum,s)=>sum+activeCount(s),0)
 $('openRubric').textContent='AI 判断规则'+(!bookReady&&bookFault?' · 读取失败':n?' · '+n:'')
}
function affectedRules(book,extra){
 return caseRows.filter(c=>c.answer&&JSON.stringify(c.answer.rubric)!==JSON.stringify(rubricFor(c,book,c===ruleTarget?extra:(c.oneRule||''))))
}
function confirmExpiration(rows){
 if(!rows.length)return true
 const n=rows.filter(c=>c.decision==='staged').length
 return confirm('新规则将使 '+rows.length+' 项旧建议失效'+(n?'，其中 '+n+' 项草稿会被撤回':'')+'。原有图像和已应用的修改会保留。继续吗？')
}
function acceptBook(result,extra,affected=[]){
 for(const c of affected){
  auditNote(c.decision==='staged'?'规则改变，撤回草稿':'规则改变，建议失效',c)
  delete c.answer;delete c.decision;delete c.failure
 }
 if(ruleTarget&&extra!==undefined)ruleTarget.oneRule=extra
 savedBook=result.book;bookRevision=result.revision;bookReady=true;bookFault=''
 $('consent').checked=false;ruleHome()
 if($('review').open){
  if(affected.includes(currentCase)&&!entries().includes(currentCase))$('caseFilter').value=''
  if(currentCase?.packet)showPacket(currentCase)
  showAdvice();renderActions()
  if(affected.length)$('recap').textContent='已更新标准。'+affected.length+' 项旧建议已失效，重新判断前请确认发送。'
 }
}
function readOfflineBook(){
 const raw=localStorage.getItem(rubricKey)
 return raw?{revision:raw,book:validateRubricBook(JSON.parse(raw))}:{revision:'empty',book:emptyRubricBook()}
}
async function loadBook(initial=false){
 try{
  let data
  if(connectedPage)data=await api('rubrics')
  else try{data=readOfflineBook()}catch(e){
   if(e.name!=='SecurityError')throw Error('无法读取离线规则，请检查浏览器本地存储。')
   sessionOnly=true;data={book:savedBook,revision:bookRevision}
  }
  const book=validateRubricBook(data.book)
  const affected=initial?[]:affectedRules(book,ruleTarget?.oneRule||'')
  if(!confirmExpiration(affected))return false
  acceptBook({book,revision:data.revision},undefined,affected)
  return true
 }catch(e){
  bookFault=e.message;bookReady=false;ruleHome()
  if($('review').open)renderActions()
  return false
 }
}
function rubricProblem(text='',retry=false){
 $('rubricError').textContent=text;$('reloadBook').hidden=!retry&&!connectedPage
}
function refreshRuleCounts(){
 const current=editingBook.scopes[editingScope]
 for(const el of $('ruleScopes').children){
  const key=el.dataset.scope,scope=editingBook.scopes[key]
  el.setAttribute('aria-pressed',key===editingScope?'true':'false')
  el.querySelector('.num').textContent=activeCount(scope)||'–'
  el.title=rubricNames[key]+'，启用 '+activeCount(scope)+' 条'+(scope.allowEdits?'':'，只判断')
 }
 $('ruleTotal').textContent=activeCount(current)+' 条启用'
 $('addRule').disabled=current.rules.length>=8
 $('useExample').disabled=current.rules.length>=8||current.rules.some(r=>r.text.trim()===ruleHints[editingScope][1])
 const blocked=editingScope!=='global'&&!editingBook.scopes.global.allowEdits
 $('allowEdits').checked=current.allowEdits
 $('permissionNote').textContent=blocked?'通用规则已关闭修改建议。此处的选择将在通用权限开启后生效。':current.allowEdits?
  '建议需你采纳到草稿并应用。证据不足时交给人工。':'只判断现状。程序仅提供「保持原样」和「交给人工」两个选项。'
 $('rubricStatus').textContent=(editingChanged()?'修改未保存　·　':'')+
  (connectedPage?'保存在此电脑，换图或重启后沿用':sessionOnly?'当前浏览器无法保存，请导出规则':'仅存此浏览器，换电脑请导出规则')
 $('saveRubric').disabled=!bookReady||bookSaving
}
function addRuleRow(rule,i){
 const row=document.createElement('div'),enabled=document.createElement('input'),area=document.createElement('textarea'),remove=document.createElement('button')
 const rules=editingBook.scopes[editingScope].rules
 row.className='ruleRow'
 enabled.type='checkbox';enabled.checked=rule.enabled;enabled.title='勾选后参与复核，取消勾选可暂停使用'
 enabled.setAttribute('aria-label','启用第 '+(i+1)+' 条规则')
 row.classList.toggle('inactive',!rule.enabled)
 enabled.onchange=()=>{rule.enabled=enabled.checked;row.classList.toggle('inactive',!rule.enabled);refreshRuleCounts()}
 area.rows=2;area.maxLength=320;area.value=rule.text;area.placeholder='输入判断条件，写明证据不足时应怎么处理'
 area.setAttribute('aria-label','第 '+(i+1)+' 条规则')
 area.oninput=()=>{rule.text=area.value;rubricProblem();refreshRuleCounts()}
 remove.className='quiet removeRule';remove.title='删除这条规则';remove.setAttribute('aria-label','删除第 '+(i+1)+' 条规则')
 remove.innerHTML='<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></svg>'
 remove.onclick=()=>{rules.splice(i,1);renderRuleScope(false)}
 row.append(enabled,area,remove);$('rubricRows').append(row)
}
function renderRuleScope(scroll=true){
 const scope=editingBook.scopes[editingScope],inCase=ruleTarget?.stage===editingScope
 $('scopeTitle').textContent=rubricNames[editingScope]
 $('scopeHint').textContent=ruleHints[editingScope][0]+(editingScope!=='global'&&activeCount(editingBook.scopes.global)?' 另有 '+activeCount(editingBook.scopes.global)+' 条通用规则。':'')
 $('ruleExample').textContent=ruleHints[editingScope][1]
 $('caseRuleBox').hidden=!inCase
 $('caseRuleName').textContent=inCase?ruleTarget.title+'　·　不随规则导出，分析版本变化后清除':''
 $('rubricRows').replaceChildren()
 scope.rules.forEach(addRuleRow)
 if(!scope.rules.length){
  const start=document.createElement('button')
  start.id='firstRule';start.textContent='＋ 写下第一条判断标准';start.onclick=()=>insertRule('')
  $('rubricRows').append(start)
 }
 if(scroll)$('ruleMain').scrollTop=0
 rubricProblem(bookReady?'':bookFault,!bookReady);refreshRuleCounts()
}
function insertRule(text){
 const rules=editingBook.scopes[editingScope].rules
 if(rules.length>=8)return
 const empty=rules.find(r=>!r.text.trim())
 if(empty){empty.text=text;empty.enabled=true}
 else rules.push({enabled:true,text})
 renderRuleScope(false)
 const area=$('rubricRows').querySelectorAll('textarea')[empty?rules.indexOf(empty):rules.length-1]
 area.focus();area.scrollIntoView({block:'nearest'})
}
function resetBookEditor(){
 editingBook=structuredClone(savedBook)
 $('caseRule').value=ruleTarget?.oneRule||'';$('caseRuleBox').open=!!$('caseRule').value
 renderRuleScope()
}
async function openRuleBook(scope,target=null){
 if(reviewBusy||bookSaving||$('rubricDialog').open)return
 await initialBook
 if(reviewBusy||bookSaving||$('rubricDialog').open)return
 ruleTarget=target;editingScope=scope
 $('consent').checked=false
 if($('review').open)renderActions()
 resetBookEditor()
 $('rubricDialog').showModal()
}
function closeRuleBook(){
 if(bookSaving||editingChanged()&&!confirm('放弃本次未保存的规则修改吗？'))return
 $('rubricDialog').close()
}
function editLock(busy){
 bookSaving=busy
 for(const id of ['rubricBody','saveRubric','reloadBook','cancelRubric','exitRubric'])$(id).inert=busy
}
async function saveRuleBook(){
 if(!bookReady||bookSaving)return
 try{
  const book=validateRubricBook(editingBook),extra=$('caseRule').value.trim()
  if(ruleTarget)rubricFor(ruleTarget,book,extra)
  const rows=affectedRules(book,extra)
  if(!confirmExpiration(rows))return
  editLock(true)
  const next={book,revision:bookRevision}
  let result=next
  if(JSON.stringify(book)===JSON.stringify(savedBook)){
   // A case-only change must not create a new library revision in other windows.
   if(connectedPage && (await api('rubrics')).revision!==bookRevision)throw Error('另一窗口已更新规则。请先重新读取规则。')
  }else if(connectedPage){
   result=await api('rubrics',next)
  }else if(!sessionOnly){
   if(readOfflineBook().revision!==bookRevision)throw Error('另一窗口已保存新规则，请导出本次编辑后重新读取。')
   const raw=JSON.stringify(book)
   localStorage.setItem(rubricKey,raw);result.revision=raw
  }
  acceptBook(result,extra,rows)
  $('rubricDialog').close()
 }catch(e){rubricProblem(e.message,bookSaving)}
 finally{editLock(false);if($('review').open)renderActions()}
}
function previewRules(){
 try{
  const book=validateRubricBook(editingBook)
  const stage=editingScope==='global'?ruleTarget?.stage||'sam':editingScope
  const c=ruleTarget?.stage===stage?ruleTarget:null
  const r=c?rubricFor(c,book,$('caseRule').value.trim()):stageRubric(book,stage,'',stage==='lineage')
  $('previewMeta').textContent=(c?c.title:rubricNames[stage]+' · 无案例，预览此步骤的通用提示')+'　·　'+r.rules.length+' 条人工标准'
  $('previewRules').textContent=rubricText(r)
  const input=c?.packet?reviewInput(c,r):null
  $('previewInstructions').textContent=reviewPrompt(stage,r,input?.boundaries||[])
  $('previewData').hidden=!c?.packet
  if(c?.packet){
   const candidates=input.candidates
   $('previewContext').textContent=c.packet.context+'\n'+input.boundaries.map(v=>v.image_id+' · '+v.count+' 个点，每步 '+v.step_um+' µm').join('\n')+'\n\n'+candidates.map(v=>v.id+' · '+v.label).join('\n')
  }
  $('previewData').open=false
  $('promptDialog').showModal();$('promptDialog').scrollTop=0
 }catch(e){rubricProblem(e.message)}
}
for(const key of Object.keys(ruleHints)){
 const b=document.createElement('button')
 b.dataset.scope=key
 b.innerHTML='<svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+rulePaths[key]+'"/></svg>'+rubricNames[key]+'<span class="num"></span>'
 b.onclick=()=>{editingScope=key;renderRuleScope()}
 $('ruleScopes').append(b)
}
$('openRubric').onclick=()=>openRuleBook('global')
$('editorRubric').onclick=()=>openRuleBook(phase==='sam'?'sam':(frames.length===2&&!scene?.dirty?'lineage':'segmentation'))
$('reviewRubric').onclick=()=>openRuleBook(currentCase?.stage||'global',currentCase)
$('exitRubric').onclick=$('cancelRubric').onclick=closeRuleBook
$('rubricDialog').oncancel=e=>{e.preventDefault();closeRuleBook()}
$('rubricDialog').onclose=()=>{editingBook=null;ruleTarget=null;$('caseRule').value='';$('rubricRows').replaceChildren();$('previewRules').textContent='';$('previewContext').textContent=''}
$('caseRule').oninput=refreshRuleCounts
$('addRule').onclick=()=>insertRule('')
$('useExample').onclick=()=>insertRule(ruleHints[editingScope][1])
$('allowEdits').onchange=()=>{editingBook.scopes[editingScope].allowEdits=$('allowEdits').checked;refreshRuleCounts()}
$('saveRubric').onclick=saveRuleBook
$('previewPrompt').onclick=previewRules
$('endPreview').onclick=()=>$('promptDialog').close()
$('reloadBook').onclick=async()=>{
 if(bookSaving||editingChanged()&&!confirm('重新读取会放弃窗口里未保存的修改。继续吗？'))return
 editLock(true)
 try{if(await loadBook())resetBookEditor();else if(bookFault)rubricProblem(bookFault,true)}
 finally{editLock(false);refreshRuleCounts();if($('review').open)renderActions()}
}
$('exportBook').onclick=()=>{
 try{
  const book=validateRubricBook(editingBook)
  const a=document.createElement('a')
  a.download='MGX-Auto-Rubric.json'
  a.href=URL.createObjectURL(new Blob([JSON.stringify(book,null,2)],{type:'application/json'}))
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  rubricProblem();$('rubricStatus').textContent='已导出五组标准，包含停用项。当前案例的临时要求不会导出。'
 }catch(e){rubricProblem(e.message)}
}
$('importBook').onclick=()=>$('chooseBook').click()
$('chooseBook').onchange=async()=>{
 const file=$('chooseBook').files[0];$('chooseBook').value=''
 if(!file)return
 try{
  if(file.size>98304)throw Error('规则文件过大，请选择由本程序导出的 JSON 文件。')
  const data=validateRubricBook(JSON.parse((await file.text()).replace(/^\uFEFF/,'')))
  if(!$('rubricDialog').open||bookSaving||!confirm('导入将替换窗口中的五组规则。请逐项检查，点击保存后才会生效。继续吗？'))return
  editingBook=data;renderRuleScope()
 }catch(e){rubricProblem(e instanceof SyntaxError?'无法读取 JSON，请选择有效的规则文件。':e.message)}
}
const initialBook=loadBook(true)
