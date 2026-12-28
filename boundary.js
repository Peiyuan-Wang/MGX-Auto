// Model proposals are unitless moves of a few indexed handles. Geometry,
// label IDs, crops, and the final mesh are resolved against the local snapshot.
let bendMode='auto'
function boundaryChoices(c){
 if(!c||c.gap!=null||c.stage==='noise')return []
 if(c.stage==='sam')return frames[c.i].polyLocked?[]:[{i:c.i,id:0,key:'shape_sam',name:tname(c.i)+' SAM'}]
 const list=c.early?[[0,c.early]]:[]
 for(const id of c.kids||[])list.push([1,id])
 if(c.cell&&!list.some(([j,id])=>c.i===j&&id===c.cell))list.push([c.i,c.cell])
 const locks=frames.map((_,j)=>reviewEvidence.protectedIds(j))
 return list.filter(([j,id])=>scene.cells[j]?.cells[id-1]&&!locks[j]?.has(id))
  .map(([i,id])=>({i,id,key:'shape_cell_'+i+'_'+id,name:tname(i)+' #'+id}))
}
function addBoundaryChoices(c,packet){
 const choices=[]
 for(const choice of boundaryChoices(c)){
  const {i,id,key,name}=choice,f=frames[i],poly=id?scene.cells[i].cells[id-1].xy:f.poly
  const count=id?12:20,step_um=id?+(2*f.s).toFixed(4):+Math.max(.5,Math.min(2,.04*Math.sqrt(polyArea(poly)/Math.PI)*f.s)).toFixed(1)
  let ring
  try{ring=outlineRing(poly,count)}catch{continue}
  const image_id=id?'anchors_'+i+'_'+id:'anchors_sam'
  const boundary={candidate_id:key,image_id,count,step_um}
  const op={type:'shape',i,cell:id,points:ring.points,normals:ring.normals,stepPx:id?2:step_um/f.s}
  // Match visible handles to the unsmoothed lattice by cyclic order.
  // A new junction vertex can shift the start of the ring.
  if(id){
   const raw=scene.cells[i].cells[id-1].lattice
   if(!raw?.length)continue
   const base=outlineRing(raw,count).points
   let best=Infinity
   for(let k=0;k<count;k++){
    const shifted=base.slice(k).concat(base.slice(0,k))
    const cost=shifted.reduce((d,[x,y],j)=>d+(x-ring.points[j][0])**2+(y-ring.points[j][1])**2,0)
    if(cost<best){best=cost;op.latticePoints=shifted}
   }
  }
  choices.push({id:key,label:'局部调整 '+name+' 的边界',name,op,boundary})
 }
 packet.candidates.unshift(...choices)
}
// Limit the targets to the chosen cell or one per frame. Never favor an
// unrelated sibling if the user picked a specific late cell on the canvas.
function boundaryTargets(c,r){
 const choices=c.packet.candidates.filter(v=>v.boundary&&allowedCandidate(v.id,r))
 if(c.bendTarget)return choices.filter(v=>v.id===c.bendTarget)
 return choices.filter((v,j)=>choices.findIndex(t=>t.op.i===v.op.i)===j)
}
function canBendCase(c){
 if(c.answer||c.stage==='noise'||c.gap!=null)return false
 const s=savedBook.scopes
 if(!s.global.allowEdits||!s[c.stage].allowEdits||c.stage==='lineage'&&!s.segmentation.allowEdits)return false
 return c.packet?boundaryTargets(c,rubricFor(c)).length>0:boundaryChoices(c).length>0
}
function bendBox(f,rings,isSAM,anchors){
 const b=boundsOf(rings.flat())
 const side=Math.max(b.w,b.h,8)*(anchors?1.40:isSAM?1.12:1.34)
 // Keep the same crop for both sides of every local comparison.
 const w=Math.min(side,f.W),h=Math.min(side,f.H)
 return {x:clip(b.cx-w/2,0,f.W-w),y:clip(b.cy-h/2,0,f.H-h),w,h}
}
function boundaryImage(f,box,size,id,caption,draw){
 const {x,y,w,h}=box,z=size/Math.max(w,h),canvas=document.createElement('canvas')
 canvas.width=Math.round(w*z);canvas.height=Math.round(h*z)
 const a=canvas.getContext('2d')
 a.drawImage(f.img,x+.5,y+.5,w,h,0,0,canvas.width,canvas.height)
 const to=([u,v])=>[(u-x)*z,(v-y)*z]
 const ring=(points,color,width=2,dash=[])=>{
  a.lineJoin='round';a.strokeStyle=color;a.lineWidth=width;a.setLineDash(dash)
  a.beginPath();for(const p of points)a.lineTo(...to(p))
  a.closePath();a.stroke();a.setLineDash([])
 }
 draw({a,ring,to,z,width:canvas.width,height:canvas.height})
 const data=canvas.toDataURL('image/jpeg',.95)
 canvas.width=canvas.height=1
 return {id,caption,data}
}
function numberedImage(choice){
 if(choice.numbered)return choice.numbered
 const {op,boundary,name}=choice,f=frames[op.i],poly=op.cell?scene.cells[op.i].cells[op.cell-1].xy:f.poly
 const box=bendBox(f,[poly],!op.cell,true)
 const caption=name+' · 青线是原边界，黄点按顺时针编号，短线指向外侧。每步约 '+boundary.step_um+' µm。'
 const img=boundaryImage(f,box,op.cell?640:800,boundary.image_id,caption,({a,ring,to,z,width,height})=>{
  ring(poly,'#041e21aa',4);ring(poly,'#21f7e6',2.1)
  const used=[]
  op.points.forEach((p,k)=>{
   const [x,y]=to(p),[nx,ny]=op.normals[k]
   const end=Math.max(9,Math.min(20,op.stepPx*z))
   let u,v
   for(const offset of [34,54,74,92]){
    u=clip(x+offset*nx,16,width-16);v=clip(y+offset*ny,16,height-16)
    if(!used.some(([i,j])=>Math.hypot(u-i,v-j)<31))break
   }
   used.push([u,v])
   a.beginPath();a.moveTo(x,y);a.lineTo(u,v);a.lineWidth=3;a.strokeStyle='#142016';a.stroke()
   a.strokeStyle='#ffe466';a.lineWidth=1.6;a.stroke()
   a.beginPath();a.moveTo(x,y);a.lineTo(x+nx*end,y+ny*end);a.strokeStyle='#ffeb7a';a.lineWidth=3.5;a.stroke()
   a.fillStyle='#ffe05a';a.beginPath();a.arc(x,y,4.5,0,2*Math.PI);a.fill();a.lineWidth=1.25;a.strokeStyle='#392708';a.stroke()
   a.fillStyle='#112324';a.strokeStyle='#ffdd65';a.lineWidth=1.8
   a.beginPath();a.arc(u,v,13.5,0,2*Math.PI);a.fill();a.stroke()
   a.fillStyle='#ffea8a';a.textAlign='center';a.textBaseline='middle';a.font='bold 16px Arial';a.fillText(k+1,u,v+.5)
  })
 })
 choice.numbered=img
 return img
}
// Use exactly the same subset for consent, prompt preview, and dispatch.
// Reserve space for anchors before dropping any lower-priority edit previews.
function reviewInput(c,r=rubricFor(c),mode=c.answer?.boundaryMode||bendMode){
 const {candidates,images,context}=c.packet
 const targets=mode==='off'?[]:boundaryTargets(c,r)
 const plain=candidates.filter(v=>!v.boundary&&v.op&&mode!=='only'&&allowedCandidate(v.id,r))
 const basics=candidates.filter(v=>v.id==='keep'||v.id==='defer')
 const alternatives=new Set(candidates.filter(v=>v.preview_id&&v.op?.type!=='noise').map(v=>v.preview_id))
 const kept=images.filter(v=>!alternatives.has(v.id)||plain.some(o=>o.preview_id===v.id)).slice(0,12-targets.length)
 const live=plain.filter(v=>!v.preview_id||kept.some(t=>t.id===v.preview_id)).slice(0,22-targets.length)
 const selected=[...targets,...live,...basics]
 return {context,candidates:selected,images:[...kept,...targets.map(numberedImage)],boundaries:targets.map(v=>v.boundary)}
}
function bendPreviewImages(pick){
 const {bend:b,op}=pick,f=frames[op.i],i=op.i
 const rings=b.rows.map(row=>row.xy)
 const originals=b.rows.map(row=>row.id?scene.cells[i].cells[row.id-1].xy:f.poly)
 const box=bendBox(f,[...rings,...originals],!b.cell,false)
 const size=b.cell?640:800
 // Trace the exact old/new contours returned by the worker, including
 // affected neighbors. The unmarked image is also available for comparison.
 const primary=b.rows.findIndex(r=>r.id===b.cell)
 const old=originals[primary],now=rings[primary]
 const absent=(a,b)=>{
  const have=new Set(b.map(q=>q.join(',')))
  return a.filter(q=>!have.has(q.join(',')))
 }
 const changes=[...absent(old,now),...absent(now,old)]
 function labels({a,to}){
  if(!b.cell)return
  a.textAlign='center';a.textBaseline='middle';a.font='bold 22px Arial'
  for(const row of b.rows){
   const {center}=scene.cells[i].cells[row.id-1]
   const [x,y]=to([(f.W-1)/2+center[0]/f.s,(f.H-1)/2-center[1]/f.s])
   a.lineWidth=5;a.strokeStyle='#09181c';a.strokeText('#'+row.id,x,y)
   a.fillStyle=row.id===b.cell?'#fff383':'#fff';a.fillText('#'+row.id,x,y)
  }
 }
 function compare(v,isAfter,zoom=false){
  const {ring}=v
  const main=isAfter?now:old
  if(!zoom&&b.cell){
   const other=isAfter?rings:originals
   other.forEach((p,k)=>{if(k!==primary){ring(p,'#051c2199',4);ring(p,'#95dfed',1.8)}})
  }
  if(isAfter){
   ring(old,'#392715bb',5.3,[9,6]);ring(old,'#ffaf41',3.6,[9,6])
   v.a.beginPath()
   for(const path of [old,now]){
    v.a.moveTo(...v.to(path[0]))
    for(const p of path)v.a.lineTo(...v.to(p))
    v.a.closePath()
   }
   v.a.fillStyle='#ffac405c';v.a.fill('evenodd')
  }
  ring(main,'#082025aa',5.6);ring(main,isAfter?'#8bff55':'#29fcec',3.3)
  if(!zoom)labels(v)
 }
 const before=boundaryImage(f,box,size,'local_before','原边界 · 青色',v=>compare(v,false))
 const after=boundaryImage(f,box,size,'local_after','调整后 · 绿线为新边界，橙色虚线为原位置',v=>compare(v,true))
 if(!changes.length)return [before,after]
 const b0=boundsOf(changes),span=Math.max(b0.w,b0.h,(b.cell?3.5:10)/f.s)
 const detail=bendBox(f,[[[b0.cx-span*.6,b0.cy-span*.6],[b0.cx+span*.6,b0.cy+span*.6]]],!b.cell,false)
 const raw=boundaryImage(f,detail,520,'local_raw','变动处放大 · 原始投影',()=>{})
 const adjusted=boundaryImage(f,detail,520,'local_detail','变动处放大 · 两条边界对照',v=>compare(v,true,true))
 return [before,after,raw,adjusted]
}
function verifyBendChange(state,i,change,cell){
 const before=state.cells[i]
 if(before.cells.length!==change.cell.cells.length||!change.affected.includes(cell))
  throw Error('局部调整未能保留细胞编号或数目。')
 assertProtectedGeometry(state,i,change)
 const protectedIds=reviewEvidence.protectedIds(i,state)
 if(change.affected.some(id=>protectedIds.has(id))||state.protectedGaps[i].some(j=>change.cell.labels[j]))
  throw Error('这段边界涉及已确认的细胞、亲子关系或手工删除的区域。')
 // The last pass of corner smoothing can also move an incident wall
 // without changing any lattice labels. Include it in the preview and log.
 const rows=change.cell.cells.filter((row,k)=>{
  const old=before.cells[k]
  return change.affected.includes(row.id)||Math.abs(row.area-old.area)>1e-9||
   row.xy.length!==old.xy.length||row.xy.some(([x,y],j)=>Math.abs(x-old.xy[j][0])+Math.abs(y-old.xy[j][1])>1e-7)
 })
 for(const row of rows){
  const ratio=row.area/before.cells[row.id-1].area
  if(!Number.isFinite(ratio)||ratio<.70||ratio>1.30)throw Error('局部调整对邻格或目标面积的影响过大。')
 }
 return rows
}
async function resolveBend(choice,result){
 const {op:spec,boundary}=choice,{i,cell,points,stepPx}=spec,f=frames[i]
 const moves=result.moves
 checkOutlineMoves(moves,boundary.count)
 if(!result.evidence_ids.includes(boundary.image_id))throw Error('缺少对应的编号图。')
 let op,rows,delta
 if(!cell){
  if(f.polyLocked)throw Error('该 SAM 选区已锁定。')
  const poly=bendSAM(f,moves,stepPx)
  op={type:'poly',i,poly};rows=[{id:0,xy:poly}]
  delta='选区投影面积 '+(polyArea(f.poly)*f.s**2).toFixed(1)+' → '+(polyArea(poly)*f.s**2).toFixed(1)+' µm²'
 }else{
  const args={id:cell,points:spec.latticePoints||points,stepPx,moves}
  op={type:'edit',i,mode:'bend',points:args}
  const change=await request('edit',{i,mode:'bend',points:args,labels:scene.cells[i].labels,poly:f.poly})
  rows=verifyBendChange(scene,i,change,cell)
  delta=rows.map(({id,area})=>'#'+id+' 面积 '+scene.cells[i].cells[id-1].area.toFixed(2)+' → '+area.toFixed(2)+' µm²').join('，')
 }
 const label=choice.name+' 局部微调'
 const shifts=moves.map(m=>m.point+' 号点'+(m.steps>0?'外扩':'内收')+' '+Math.abs(m.steps)+' 步').join('，')
 const details=shifts+'（每步约 '+boundary.step_um+' µm） · '+delta
 return {id:choice.id,label,op,preview_id:'local_after',bend:{cell,rows,details,anchor:boundary.image_id}}
}
function updateBendPanel(){
 const c=currentCase,show=!!c
 $('bendPanel').hidden=!show
 $('reviewAgain').hidden=!c?.answer
 $('reviewAgain').disabled=!!reviewBusy
 if(!show)return
 const mode=c.answer?.boundaryMode||bendMode,hasReply=!!c.answer
 $('boundaryMode').value=mode
 $('boundaryMode').disabled=!!reviewBusy||hasReply
 const choices=c.packet?.candidates.filter(v=>v.boundary)||[]
 const r=rubricFor(c)
 const locked=!r.allowEdits||!r.allowCellEdits
 const selector=$('boundaryTarget')
 selector.hidden=choices.length<=1||mode==='off'||locked
 selector.disabled=!!reviewBusy||hasReply
 if(!selector.hidden){
  selector.replaceChildren(new Option('自动选取 · 每期一格',''),...choices.map(v=>new Option(v.name,v.id)))
  selector.value=c.bendTarget||''
 }
 const targets=c.packet?boundaryTargets(c,r):[]
 $('bendNote').textContent=c.stage==='noise'||c.gap!=null?(mode==='only'?'此案例没有可调轮廓，将在批量中跳过。':'本案例没有可调边界。此设置也适用于本批次其他案例。'):mode==='off'?'已关闭编号点微调。':locked?'判断规则已禁止修改边界。':!c.packet?'准备编号图…':
 !targets.length?'当前边界已受保护或没有可用轮廓。':
 (mode==='only'?'仅可微调、保持或交给人工。':'')+targets.map(v=>v.name).join('、')+' · 黄点可沿内外方向移动，最多 4 点，每点 3 步。'
}
function redrawBendChoices(){
 $('consent').checked=false;reviewError('');$('recap').textContent=''
 if(currentCase?.packet)showPacket(currentCase)
 renderActions()
}
$('boundaryMode').onchange=()=>{bendMode=$('boundaryMode').value;redrawBendChoices()}
$('boundaryTarget').onchange=()=>{if(currentCase){currentCase.bendTarget=$('boundaryTarget').value;redrawBendChoices()}}
$('reviewAgain').onclick=()=>{
 const c=currentCase
 if(reviewBusy||!c?.answer)return
 if(!confirm('重新判断会撤回本案例未应用的草稿，保留原图和历史记录。之后需要再次确认发送。继续吗？'))return
 auditNote('重新判断，原建议失效',c)
 delete c.answer;delete c.decision;delete c.failure
 if(!entries().includes(c))$('caseFilter').value=''
 showAdvice();redrawBendChoices()
}
