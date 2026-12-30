// Revisions belong to a snapshot of geometry and lineage, never a viewport.
let revision=0,reviewLog=[],caseRows=[],currentCase=null,reviewBusy='',activeReview=null,stopRun=false
const caseStatus={accept:'已采纳',reject:'已拒绝',defer:'待人工',staged:'待应用'}
function auditNote(action,entry,details=''){
 let r=entry?.answer
 reviewLog.push([new Date().toISOString(),revision,entry?.id||'',entry?.title||'',action,r?.provider||'',r?.model||'',r?.result.candidate_id||'',r?.pick.label||'',r?.result.reason||'',r?.result.next_check||'',r?.result.evidence_ids.join(', ')||'',[details,r?.pick.bend?.details].filter(Boolean).join(' · '),r?.rubric?rubricText(r.rubric):'',rubricResults(r)])
}
function invalidateReviews(note=''){
 if(note&&reviewLog.length)auditNote(note)
 revision++;caseRows=[];currentCase=null
 $('evPics').replaceChildren();$('caseList').replaceChildren();$('largeEvidence').removeAttribute('src')
 $('consent').checked=false
}
function freshReviews(){bendMode='auto';reviewLog=[];invalidateReviews();revision=1}
function reviewError(err){$('reviewError').textContent=err?.message||err||''}
function entries(){
 const query=$('caseSearch').value.trim().toLowerCase(),filter=$('caseFilter').value
 return caseRows.filter(v=>(!query||(v.title+' '+v.id).toLowerCase().includes(query))&&
  (!filter||v.stage===filter||filter==='double'&&v.kids?.length===2||filter==='multiple'&&v.kids?.length>2||filter==='pending'&&!v.answer||filter==='result'&&v.answer||filter==='defer'&&(v.decision==='defer'||v.answer?.pick.id==='defer')))
}
function drafts(){return caseRows.filter(c=>c.decision==='staged')}
function batch(){
 const all=entries(),index=all.indexOf(currentCase)
 if(index<0||currentCase.answer||!currentCase.packet)return []
 if(bendMode==='only'&&$('sendScope').value!=='all'&&!canBendCase(currentCase))return []
 const allowed=c=>!c.answer&&(bendMode!=='only'||canBendCase(c))
 if($('sendScope').value==='all')return all.filter(allowed)
 return all.slice(index).filter(allowed).slice(0,+$('sendScope').value)
}
function renderList(){
 const list=entries(),send=new Set(batch()),box=$('caseList'),scroll=box.scrollTop
 $('numCases').textContent=list.length+' / '+caseRows.length+' 项'
 const nodes=list.map(c=>{
  const button=document.createElement('button'),status=document.createElement('small')
  button.textContent=c.title
  button.classList.toggle('selected',c===currentCase);button.classList.toggle('marked',send.has(c)&&canSend())
  status.textContent=caseStatus[c.decision]||(c.answer?(c.answer.pick.id==='defer'?'需人工判断':'建议 · '+c.answer.pick.label):c.failure?'上次未完成':send.has(c)&&canSend()?'本次选中':c.packet?'已预览':'未判断')
  button.append(status);button.disabled=!!reviewBusy;button.onclick=()=>showCase(c)
  return button
 })
 box.replaceChildren(...nodes);box.scrollTop=scroll
}
function renderActions(){
 const c=currentCase,n=drafts().length,send=batch(),busy=!!reviewBusy
 $('reviewSettings').textContent=providerTitle()+' · 设置'
 $('reviewSub').textContent=(phase==='sam'?'01  选区和表面':frames.length===1?'02  细胞分割':scene?.dirty?'02  仅核查分割，关联需先更新追踪':'02  细胞和亲子关系')+'　·　已获建议 '+caseRows.filter(q=>q.answer).length+' 项'
 for(const id of ['closeReview','reviewSettings','caseSearch','caseFilter','consent','sendScope','take','decline','later','applyDraft'])$(id).disabled=busy
 if(c?.answer?.pick.bend&&c.packet?.previewFor!==c.answer.id)$('take').disabled=true
 $('applyDraft').disabled=busy||!bookReady;$('applyDraft').hidden=!n;$('applyDraft').textContent='应用 '+n+' 项草稿'
 $('cancelReview').hidden=reviewBusy!=='send'
 $('locate').disabled=busy||!c||!(phase==='sam'||c.cell||c.gap!=null)
 $('sendControls').hidden=!canSend()||!!c?.answer||!c
 ruleBar();updateBendPanel()
 $('send').disabled=busy||!bookReady||!send.length||!$('consent').checked||!$('model').value.trim()
 $('send').textContent='请 Agent 判断'+(send.length?' '+send.length+' 项':'')
 $('usage').hidden=provider!=='chatgpt'
 $('cost').textContent=!canSend()?(connectedPage?'当前仅本地预览。点击右上角设置，选择 API 或授权 ChatGPT 套餐。':'当前仅离线预览。使用试用包里的启动器可开启模型判断。'):
  c?.answer?'采纳的修改先进入草稿，应用后可在编辑器撤销。改动会使同版其他建议过期。':
  (provider==='chatgpt'?authState.chatgpt.label||'ChatGPT':providerTitle())+' · '+$('model').value+' · 最多 '+send.length+' 次请求'+(provider==='api'?'，按 API 用量计费。':'，使用 ChatGPT 套餐或积分。')+'仅发送标出案例的证据图、指标、候选及适用规则。不传原始堆栈。'
 if(bendMode==='only'&&c&&!c.answer&&!send.length&&!busy)$('cost').textContent='仅调局部边界时，会跳过没有可调轮廓的案例。可切回「允许局部微调」查看其他方案。'
 renderList()
}
function impactText(op){
 if(op?.type==='links'){
  const before=familyMap(),changes=[]
  for(const [id,to] of Object.entries(op.values)){
   const from=parentOf(+id)
   if(from)changes.push('#'+from+' 的后代 '+before.get(from).length+' → '+(before.get(from).length-1))
   if(to){const count=before.get(to)?.length||0;changes.push('#'+to+' 的后代 '+count+' → '+(count+1))}
  }
  return '应用后　'+changes.join('，')+'。不对称性将按新关系计算。'
 }
 if(op?.mode==='bend')return '局部共边会同步更新，细胞数量和编号保持不变。'+(frames.length===2?'应用后请更新追踪。':'')
 if(op?.type==='edit')return '应用后　会重新计算面积和细胞编号。'+(frames.length===2?'请再点「更新追踪」检查亲子关系。':'')
 if(op?.type==='noise')return '应用后　使用同一深度重新投影，手工涂抹保留。'
 if(op?.type==='poly')return '应用后　将按新选区内的细胞中心计算面积。'
 return ''
}
function showAdvice(){
 const c=currentCase,r=c?.answer
 showChecks(r)
 $('advice').hidden=!r
 if(!r)return
 const {result,pick}=r
 $('proposal').textContent=(c.decision?caseStatus[c.decision]+' · ':'Agent 建议 · ')+pick.label
 $('reason').textContent=result.reason;$('nextCheck').textContent='请核对　'+result.next_check
 $('bendDetails').hidden=!pick.bend;$('bendDetails').textContent=pick.bend?.details||''
 $('impact').textContent=impactText(pick.op)
 $('citations').textContent=r.model+'　依据　'+result.evidence_ids.join('、')
 $('decisions').hidden=!!c.decision&&c.decision!=='staged'
 $('take').hidden=pick.id==='defer';$('take').textContent=c.decision==='staged'?'撤回草稿':pick.id==='keep'?'同意保持原样':'采纳到草稿'
}
function showPacket(c){
 const rubric=rubricFor(c)
 const {context,images,candidates,boundaries}=reviewInput(c,rubric)
 $('evContext').textContent=context+'\n\n'+rubricText(rubric)
 $('evOptions').replaceChildren(...candidates.map(v=>{let li=document.createElement('li');li.textContent=v.id+' · '+v.label;return li}))
 const best=c.answer?.pick.preview_id,op=c.answer?.pick.op
 const bend=c.answer?.pick.bend
 if(bend){
  if(c.packet.previewFor!==c.answer.id){
   c.packet.localPreview=bendPreviewImages(c.answer.pick)
   c.packet.previewFor=c.answer.id
  }
  images.unshift(...c.packet.localPreview)
 }
 const base=bend?'local_before':op?.type==='edit'?'labels_'+op.i:op?.type==='noise'&&best==='after'?'before':'current'
 const priority=bend?[base,best,'local_raw','local_detail',bend.anchor,bend.cell?'raw_'+op.i:'field']:!best&&boundaries.length?[...boundaries.map(v=>v.image_id),c.stage==='sam'?'field':'raw_'+(candidates[0]?.op?.i||0)]:best?[base,best,...(op?.type==='edit'?['raw_'+op.i]:[])]:c.stage==='noise'&&images.some(v=>v.id==='local_mask')?['before','after','local_mask','repairs']:[]
 const rank=v=>priority.includes(v.id)?priority.indexOf(v.id):priority.length
 const sorted=images.slice().sort((a,b)=>rank(a)-rank(b))
 $('evPics').replaceChildren(...sorted.map(v=>{
  const b=document.createElement('button'),im=new Image()
  im.src=v.data;im.alt=v.caption
  const suffix=document.createElement('small');suffix.textContent=v.id
  b.append(im,document.createTextNode((v.id===best?'建议方案　':best&&v.id===base?'当前方案　':'')+v.caption),suffix)
  b.classList.toggle('recommended',v.id===best)
  b.onclick=()=>{$('largeEvidence').src=v.data;$('imageText').textContent=v.caption;$('zoomEvidence').showModal()}
  return b
 }))
 $('contextDetails').hidden=false
}
function reviewLocked(op){
 if(op?.type==='poly')return frames[op.i].polyLocked
 if(op?.type==='noise')return frames[op.i].noiseLocked
 if(op?.type==='links')return scene.dirty||scene.meta.poor||Object.keys(op.values).some(k=>Object.hasOwn(scene.overrides,k)||Object.hasOwn(scene.agentLinks,k))
 return false
}
async function evidenceFor(c){
 if(c.packet)return c.packet
 const packet=await agentEvidence(c)
 const protocol=$('protocol').value.trim()
 if(protocol)packet.context+='\n实验室复核口径，仅供判断，不改变测量规则。'+protocol
 const before=packet.candidates.length
 packet.candidates=packet.candidates.filter(v=>v.op&&!reviewLocked(v.op))
 if(before!==packet.candidates.length)packet.context+='\n已由人确定的调整受保护，仅评估列表中的可用操作。'
 addBoundaryChoices(c,packet)
 packet.candidates.push({id:'keep',label:'保持当前方案'},{id:'defer',label:'证据不足，交给人工判断'})
 c.packet=packet
 // Discard old image buffers. Draft geometry, decisions and citations stay in memory.
 const cache=caseRows.filter(t=>t.packet&&t!==currentCase&&t!==c)
 if(cache.length>10)for(const old of cache.slice(0,-10))delete old.packet
 return packet
}
async function showCase(c){
 if(reviewBusy)return
 currentCase=c;$('consent').checked=false;reviewError(c?.failure)
 $('caseView').scrollTop=0;$('evPics').replaceChildren();$('contextDetails').hidden=true
 $('caseTitle').textContent=c?.title||'未找到案例。可返回图中点选任一细胞再复核。'
 $('caseStep').textContent=c?'版本 '+revision+'  ·  点击图片放大':''
 showAdvice()
 if(!c){$('recap').textContent='';renderActions();return}
 reviewBusy='preview';$('recap').textContent='正在本地对比候选…';renderActions()
 try{await evidenceFor(c);showPacket(c)}catch(err){reviewError(err)}
 finally{reviewBusy='';$('recap').textContent='';renderActions()}
}
function openReview(){
 if(phase==='sam'&&frames[0]?.layer==='L2')return tell('请用双层对照与侧面剖面核查 L2。完成分割后可使用 Agent 复核细胞。')
 if(job||gesture||!frames.length||$('review').open)return
 const target=phase==='cells'&&chosen.id?agentTarget(chosen.i,chosen.id):null
 if(!caseRows.length)caseRows=agentQueue()
 if(target&&!caseRows.some(c=>c.id===target.id))caseRows.unshift(target)
 if(target){
  const found=caseRows.find(q=>q.id===target.id)
  if(!found.answer){
   if(found.i!==target.i||found.cell!==target.cell){found.i=target.i;found.cell=target.cell;delete found.packet}
   found.bendTarget='shape_cell_'+target.i+'_'+target.cell
  }
 }
 $('caseSearch').value='';$('caseFilter').value='';$('sendScope').value='1'
 $('review').showModal()
 const c=caseRows.find(c=>c.id===target?.id)||currentCase||caseRows.find(c=>phase==='sam'&&c.i===active)||caseRows[0]
 showCase(c).then(()=>$('caseList').querySelector('.selected')?.scrollIntoView({block:'nearest'}))
}
function closeReview(){
 if(reviewBusy)return false
 if(drafts().length&&!confirm('还有未应用的草稿。返回后若修改原图分析结果，草稿将过期。仍要返回吗？'))return false
 $('review').close();return true
}
$('openReview').onclick=openReview
$('closeReview').onclick=closeReview
$('review').oncancel=e=>{e.preventDefault();closeReview()}
$('endZoom').onclick=()=>$('zoomEvidence').close()
let searchTimer
function applyFilters(){
 clearTimeout(searchTimer)
 if(!$('review').open||reviewBusy)return
 const list=entries()
 if(list.includes(currentCase))renderActions()
 else showCase(list[0]).then(()=>{if(document.activeElement===document.body)$('caseSearch').focus()})
}
$('caseSearch').oninput=()=>{
 $('consent').checked=false;clearTimeout(searchTimer);renderActions()
 searchTimer=setTimeout(applyFilters,320)
}
$('caseFilter').onchange=()=>{$('consent').checked=false;applyFilters()}
$('sendScope').onchange=()=>{$('consent').checked=false;renderActions()}
$('consent').onchange=renderActions
$('locate').onclick=()=>{
 const c=currentCase
 if(!c||!closeReview())return
 setFocus(-1);active=c.i
 if(phase==='sam'){mode('shape');fitView(frames[c.i],false)}
 else if(c.cell){mode('inspect');selectCell(c.i,c.cell,true)}
 else if(c.gap!=null){
  const f=frames[c.i],{cx,cy}=boundsOf(gapList(scene.cells[c.i])[c.gap].xy)
  f.cx=cx;f.cy=cy;f.z=Math.min(f.canvas.clientWidth,f.canvas.clientHeight)*f.s/36;$('gapLayer').checked=true;mode('insert')
  tell('疑似漏格位于画面中央。可点封闭空白或沿一格画圈，确认后再补回。')
 }
 sync();redraw()
}
async function runModel(c,params){
 const packet=await evidenceFor(c)
 if(stopRun)throw Error('已停止，已发送的请求仍可能产生用量。')
 const rubric=rubricFor(c),includesCells=packet.candidates.some(v=>isCellEdit(v.id))
 const boundaryMode=bendMode
 const {candidates:allowed,images,boundaries,context}=reviewInput(c,rubric,boundaryMode)
 if(boundaryMode==='only'&&!boundaries.length)throw Error('选中对象没有可调整的边界。')
 const {id}=await api('reviews',{...params,case_id:c.id,stage:c.stage,context,images,boundaries,rubric,rubricRevision:bookRevision,
  candidates:allowed.map(({id,label})=>({id,label})),consent:true})
 activeReview=id
 try{
  while(true){
   if(stopRun){await api('reviews/'+id+'/cancel',{});throw Error('已停止，已发送的请求仍可能产生用量。')}
   const reply=await api('reviews/'+id)
   if(reply.status==='pending'){await new Promise(r=>setTimeout(r,700));continue}
   if(stopRun||reply.status==='cancelled')throw Error('已停止本次判断。')
   if(reply.status!=='completed')throw Error(reply.error||'模型未返回有效建议。')
   if(revision!==params.revision||reply.revision!==revision||reply.case_id!==c.id)throw Error('当前结果已变，请重新复核。')
   const result=reply.result
   let pick=allowed.find(v=>v.id===result.candidate_id)
   if(!pick||!result.evidence_ids.every(i=>images.some(v=>i===v.id)))throw Error('候选或依据不属于当前案例，请交给人工复核。')
   if(pick.boundary){
    try{
     pick=await resolveBend(pick,result)
     if(c===currentCase){
      packet.localPreview=bendPreviewImages(pick)
      packet.previewFor=id
     }
    }
    catch(e){
     const msg='局部调整未通过本机检查，未生成草稿。'+e.message
     auditNote('局部调整已拦截',{...c,answer:{...params,id,result,pick,rubric}},msg+' '+JSON.stringify(result.moves))
     throw Object.assign(Error(msg),{invalidGeometry:true})
    }
    if(stopRun||revision!==params.revision)throw Error('操作已取消或分析版本已变，未采纳调整。')
   }
   c.answer={...params,id,result,pick,rubric,includesCells,boundaryMode};c.failure=''
   auditNote('模型建议',c)
   break
  }
 }finally{activeReview=null}
}
$('send').onclick=async()=>{
 const cases=batch(),params={revision,provider,model:$('model').value.trim()}
 if(reviewBusy||!bookReady||!canSend()||!$('consent').checked||!params.model||!cases.length)return
 if(cases.length>10&&!confirm('你选择了 '+cases.length+' 个案例，最多会向 OpenAI 发送 '+cases.length+' 次多图请求，可能消耗较多额度。确定发送？'))return
 reviewBusy='send';stopRun=false;$('consent').checked=false;reviewError();renderActions()
 let completed=0,blocked=0
 try{
  for(const row of cases){
   if(stopRun)throw Error('已停止，已发送的请求仍可能产生用量。')
   $('recap').textContent='正在判断 '+(completed+1)+' / '+cases.length+'　'+row.title
   try{await runModel(row,params)}
   catch(e){
    if(!e.invalidGeometry||stopRun)throw e
    blocked++;row.failure=e.message
    if(row===currentCase)reviewError(e)
   }
   completed++;renderActions()
   if(row===currentCase){showPacket(row);showAdvice();$('caseView').scrollTop=0}
  }
 }catch(err){
  if(cases[completed]){cases[completed].failure=err.message;auditNote(stopRun?'取消':'未完成',cases[completed],err.message)}
  reviewError(err)
  if(provider==='chatgpt')try{await refreshAuth()}catch{}
 }finally{
  reviewBusy='';renderActions()
  $('recap').textContent='已收到 '+(completed-blocked)+' / '+cases.length+' 项建议。'+(blocked?blocked+' 项局部调整未通过本机检查。':'')+'请逐项核查，未采纳的建议不会改变结果。'
 }
}
$('cancelReview').onclick=()=>{
 stopRun=true
 if(activeReview)api('reviews/'+activeReview+'/cancel',{}).catch(()=>{})
}
function unchangedRubric(c){
 return bookReady&&c.answer?.rubric&&JSON.stringify(c.answer.rubric)===JSON.stringify(rubricFor(c))&&allowedCandidate(c.answer.pick.id,c.answer.rubric)
}
async function submitDecision(c,decision){
 const a=c.answer
 if(!a||!unchangedRubric(c)||a.revision!==revision||!caseRows.includes(c))throw Error('结果已更新，请重新判断。')
 await api('reviews/'+a.id+'/decision',{revision,candidate_id:a.pick.id,decision,rubricRevision:bookRevision})
}
async function decide(action){
 const c=currentCase
 if(reviewBusy||!c?.answer)return
 if(!unchangedRubric(c))return reviewError('判断规则已变化，请重新核查。')
 if(action==='accept'&&c.answer.pick.op){
  if(c.answer.pick.bend&&c.packet?.previewFor!==c.answer.id)return reviewError('请先查看边界变化预览。')
  c.decision=c.decision==='staged'?'':'staged'
  $('recap').textContent=c.decision?'已放入草稿。可继续复核同批案例，再点「应用草稿」。':'已从草稿撤回。'
  showAdvice();renderActions();return
 }
 reviewBusy='decision';reviewError();renderActions()
 try{
  await submitDecision(c,action)
  c.decision=action;auditNote(caseStatus[action],c)
  $('recap').textContent=action==='defer'?'可用「图中定位」返回原图手改。':'已记录，图像和关系未变。'
 }catch(err){reviewError(err)}
 finally{reviewBusy='';showAdvice();renderActions()}
}
$('take').onclick=()=>decide('accept')
$('decline').onclick=()=>decide('reject')
$('later').onclick=()=>decide('defer')

// Reindex only cells that have survived an edit intact. Manual relationships
// and agent-assisted decisions remain separate even after label renumbering.
function remapRelations(relations,i,mapping){
 const out={}
 for(const [child,parent] of Object.entries(relations)){
  if(i===1){if(mapping[child])out[mapping[child]]=parent}
  else if(!parent||mapping[parent])out[child]=parent?mapping[parent]:null
 }
 return out
}
// Shared walls may move slightly when a neighbouring corner is repaired,
// even if the label ID survives. Check actual vertices on locked cells.
function assertProtectedGeometry(state,i,change){
 for(const id of reviewEvidence.protectedIds(i,state)){
  const prev=state.cells[i].cells[id-1]?.xy,next=change.cell.cells[change.mapping[id]-1]?.xy
  const same=(a,b)=>Math.abs(a[0]-b[0])<1e-5&&Math.abs(a[1]-b[1])<1e-5
  const first=prev&&next?.findIndex(p=>same(p,prev[0]))
  if(!prev||!next||prev.length!==next.length||first<0||
   ![1,-1].some(d=>prev.every((p,k)=>same(p,next[(first+d*k+next.length)%next.length]))))
   throw Error('此次改动会移动已确认细胞 #'+id+' 的边界，请保留原状或人工复核。')
 }
}
function withEdit(state,i,change,protect=false){
 if(protect)assertProtectedGeometry(state,i,change)
 carryChecks(state.cells[i],change.cell,i,change.mapping)
 const {mapping,affected}=change
 const overrides=remapRelations(state.overrides,i,mapping),agentLinks=remapRelations(state.agentLinks,i,mapping)
 const protectedGaps=state.protectedGaps.slice()
 const old=state.cells[i].labels,now=change.cell.labels
 if(protect&&protectedGaps[i].some(j=>now[j]))throw Error('这次改动会恢复已手工删除的范围，已停止。')
 const empty=new Set(protectedGaps[i].filter(j=>!now[j]))
 for(let j=0;j<old.length;j++)if(old[j]&&!now[j])empty.add(j)
 protectedGaps[i]=[...empty]
 const locked=state.locked.slice(),mapped=locked[i].map(k=>mapping[k]).filter(Boolean)
 if(protect&&(mapped.length!==locked[i].length||Object.keys(overrides).length<Object.keys(state.overrides).length||Object.keys(agentLinks).length<Object.keys(state.agentLinks).length))
  throw Error('这次改动会碰到已确认的细胞或关联。请撤回冲突的草稿，或返回图中手改。')
 locked[i]=Array.from(new Set(mapped.concat(affected)))
 const cells=state.cells.slice(),edits=state.edits.slice();cells[i]=change.cell;edits[i]++
 if(state.conflicts?.length){
  const other=1-i,g=cells[other]
  cells[other]={...g,cells:g.cells.map(r=>({...r,flags:r.flags.filter(t=>!t.startsWith('两格对应一格'))}))}
 }
 return {...state,cells,edits,overrides,agentLinks,locked,protectedGaps,dirty:frames.length===2,links:[],conflicts:[]}
}
async function draftScene(list){
 let state=scene
 const updates={},touched=new Set()
 for(const {answer:{pick:{op}}} of list){
  if(reviewLocked(op))throw Error('操作与人工修改冲突，请重新判断。')
  if(op.type==='links')for(const [key,to] of Object.entries(op.values)){
   if(touched.has(key)||!scene.cells[1].cells[key-1]||to!==null&&!scene.cells[0].cells[to-1])throw Error('关联草稿中有重复或失效编号。')
   touched.add(key);updates[key]=to
  }
 }
 state={...state,agentLinks:{...state.agentLinks,...updates}}
 for(const c of list){
  const op=c.answer.pick.op
  if(op.type==='links')continue
  if(op.type!=='edit')throw Error('不支持的修改。')
  const {i,mode,points}=op
  const calc=labels=>request('edit',{i,labels,mode,points,poly:frames[i].poly})
  const change=await calc(state.cells[i].labels)
  if(mode==='bend'){
   const before=c.answer.pick.bend
   const rows=verifyBendChange(state,i,change,before.cell)
   if(JSON.stringify(rows)!==JSON.stringify(before.rows))throw Error('当前局部轮廓与预览不一致，请分开应用或重新判断。')
  }
  // An earlier staged edit may have changed the local optimum. Never apply
  // a correction different from the one shown to the reviewer.
  if(state.cells[i]!==scene.cells[i]){
   const original=await calc(scene.cells[i].labels)
   const shapes=r=>JSON.stringify(r.affected.map(id=>JSON.stringify(r.cell.cells[id-1].xy)).sort())
   if(shapes(change)!==shapes(original))throw Error('多项分割草稿互相影响，实际轮廓与预览不符。请分开处理。')
  }
  state=withEdit(state,i,change,true)
 }
 return state
}
async function commitDrafts(){
 const list=drafts()
 if(reviewBusy||!list.length)return
 const unanswered=caseRows.filter(c=>c.answer&&!c.decision).length
 if(unanswered&&!confirm('本次应用将更新分析版本，另有 '+unanswered+' 项未处理的建议会过期。仍要应用吗？'))return
 reviewBusy='apply';reviewError();renderActions()
 $('recap').textContent='核对版本、人工修改和局部轮廓…'
 try{
  const sam=phase==='sam',state=sam?null:await draftScene(list)
  const surfaces=new Map()
  if(sam)for(const c of list){
   const op=c.answer.pick.op,f=frames[op.i]
   if(!f||reviewLocked(op))throw Error('当前已有人工作出的调整。请返回编辑核查。')
   const change=surfaces.get(f)||{}
   if(op.type==='poly'&&validPoly(op.poly))Object.assign(change,{poly:op.poly,polyLocked:true})
   else if(op.type==='noise')Object.assign(change,{denoise:op.denoise,localNoise:op.localNoise||null,noiseLocked:true})
   else throw Error('无效的表面修改。')
   surfaces.set(f,change)
  }
  if(list.some(c=>!unchangedRubric(c)||c.answer.revision!==revision||!caseRows.includes(c)))throw Error('分析版本已变。请重新复核。')
  await api('decisions',{items:list.map(c=>({id:c.answer.id,revision,rubricRevision:bookRevision,candidate_id:c.answer.pick.id,decision:'accept'}))})
  for(const c of list)auditNote('应用草稿',c,c.answer.pick.op.type)
  if(sam){
   for(const [f,change] of surfaces)recordSAM(f,change,samState(f),true)
  }else{chosen={};record(state);mode('inspect')}
  $('review').close()
  if(sam)for(const f of surfaces.keys()){
   try{await applyNoise(f)}catch(e){tell('改动已保留。投影更新失败，请重试或撤销。'+e.message,true);return}
  }
  tell('已应用 '+list.length+' 项建议。'+(state?.dirty?'请更新追踪并核对新的亲子关系。':'请检查改动，再确认本阶段。')+'可撤销。')
 }catch(e){reviewError(e);$('recap').textContent='未应用到图像。'}
 finally{reviewBusy='';if($('review').open)renderActions()}
}
$('applyDraft').onclick=commitDrafts
