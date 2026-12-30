// Result measurements are always retained in the library. These selections
// affect only the files placed in the archive or group workbook.
function samTable(rows){
 const fmt=(v,d=2)=>Number.isFinite(v)?String(+v.toFixed(d)):'—'
 return '<div class="stScroll"><table class="measure"><thead><tr><th>时间</th><th>细胞数</th><th>曲面面积<br>µm²</th><th>投影面积<br>µm²</th><th>等效半径<br>µm</th><th>穹顶弧度<br>rad</th><th>圆心角<br>°</th><th>曲率<br>µm⁻¹</th><th>有效剖面</th></tr></thead><tbody>'+
 rows.map((r,i)=>'<tr>'+[rows.length===1?'单期':i?'24 h':'0 h',r.count,fmt(r.area),fmt(r.projectedArea),fmt(r.radius),fmt(r.arc,4),fmt(r.arc==null?null:r.arc*180/Math.PI),fmt(r.curvature,5),r.profiles].map(s=>'<td>'+s+'</td>').join('')+'</tr>').join('')+
 '</tbody></table></div><small>SAM 等效半径按投影面积换算。穹顶弧度取过形心剖面的拟合圆心角均值。高度或有效剖面不足时相应指标显示 —。</small>'
}
const outputOptions=(()=>{
 const base=[['excel','Excel · 分析明细与 SAM 测量'],['mesh','MGXM · 细胞网格'],['qc','JPG · 分割核查（L2 另含置信图与数值 TIFF）'],['size','JPG · 细胞面积'],['size-merge','JPG · 面积叠加']]
 const pair=base.concat([['proliferation','JPG · 分裂比例'],['asy','JPG · 分裂不对称性'],['asy-0.45','JPG · Asy 0.45'],['growth','JPG · 生长速率']])
 const details=[['x-sam','SAM 测量'],['x-size','细胞面积 · size'],['x-review','选区坐标与复核记录']]
 const series=details.concat([['x-parents','关联与边缘排除'],['x-asy','分裂不对称性 · asy'],['x-growth','生长速率 · growth']])
 const lists={single:[['输出文件',base],['Excel 明细',details]],pair:[['输出文件',pair],['Excel 明细',series]],study:[
  ['Excel 工作表',studyModel.sheetOptions.map(s=>['s-'+s.key,s.label])],['统计指标',studyModel.metrics.map(m=>['m-'+m.field,studyModel.label(m)])]]}
 const dialog=$('outDialog'),panel=$('outPanel'),notice=$('outNotice')
 let defaults={},custom={},mode,after,writing=false,unavailable=false
 function update(book){
  defaults=book.outputDefaults||{};unavailable=false;summary()
 }
 const ready=studyStorage.load().then(r=>update(r.book)).catch(()=>{unavailable=true;summary()})
 const values=(m,preferred)=>lists[m].flatMap(([,items])=>{
  const keys=items.map(row=>row[0]),selected=keys.filter(k=>preferred?.includes(k))
  return selected.length?selected:keys
 })
 const current=m=>values(m,custom[m]||defaults[m])
 function summary(){
  const v=current(analysisMode).filter(k=>!k.startsWith('x-'))
  $('outputSummary').textContent=(unavailable?'默认设置读取失败，使用本次设置 · ':'')+
   [v.includes('excel')?'Excel':'',v.includes('mesh')?'MGXM':'',v.some(k=>k!=='excel'&&k!=='mesh')?v.filter(k=>k!=='excel'&&k!=='mesh').length+' 张 JPG':''].filter(Boolean).join(' · ')
 }
 function syncSections(){
  if(mode!=='study')panel.lastElementChild.hidden=!panel.querySelector('[value="excel"]').checked
 }
 panel.onchange=syncSections
 function populate(keys){
  panel.replaceChildren()
  for(const [heading,items] of lists[mode]){
   const block=document.createElement('fieldset'),title=document.createElement('legend')
   title.textContent=heading;block.append(title)
   const toggle=document.createElement('button')
   toggle.className='text';toggle.textContent='全选 / 清空'
   toggle.onclick=()=>{const boxes=[...block.querySelectorAll('input')],select=boxes.some(b=>!b.checked);boxes.forEach(b=>b.checked=select);syncSections()}
   title.append(toggle)
   for(const [key,label] of items){
    const row=document.createElement('label'),input=document.createElement('input')
    input.type='checkbox';input.value=key;input.checked=keys.includes(key)
    row.append(input,label);block.append(row)
   }
   panel.append(block)
  }
  syncSections()
 }
 async function open(m,callback){
  await ready
  mode=m;after=callback
  $('outTitle').textContent=({pair:'时序分析',single:'单个样本分析',study:'实验统计'})[mode]+' · 输出设置'
  $('outHint').textContent=m==='study'?'选择统计指标和原始明细工作表。说明页始终保留，缺少数据的指标不会补零。':'勾选 Excel 时始终包含概览。调整明细只影响下载，实验库仍保存完整测量数据。'+(m==='pair'?'设置也用于后续批量分析。':'')
  notice.textContent=unavailable?'暂时无法读取实验库，仍可调整本次输出。':'默认设置会在下次分析时使用。'
  $('outApply').textContent=callback?'应用并重新下载':'仅本次应用'
  populate(current(mode));dialog.showModal()
 }
 async function apply(persist){
  const chosen=[...panel.querySelectorAll('input:checked')].map(el=>el.value)
  if(!chosen.length||[...panel.children].some(f=>!f.hidden&&!f.querySelector('input:checked'))){
   notice.textContent='每个显示的区域至少勾选一项。';return
  }
  if(persist){
   writing=true;dialog.inert=true
   try{await studyUI.saveDefaults(mode,chosen);delete custom[mode]}
   catch(error){notice.textContent=error.message;return}
   finally{dialog.inert=false;writing=false}
  }else custom[mode]=chosen
  summary();dialog.close();after?.()
 }
 $('outAll').onclick=()=>populate(values(mode))
 $('outRestore').onclick=()=>populate(values(mode,defaults[mode]))
 $('outCancel').onclick=()=>dialog.close()
 $('outApply').onclick=()=>apply(false)
 $('outSave').onclick=()=>apply(true)
 dialog.oncancel=e=>{if(writing)e.preventDefault()}
 $('chooseFiles').onclick=$('cellOutput').onclick=()=>open(analysisMode)
 $('changeOutput').onclick=()=>open(analysisMode,()=>$('next').click())
 $('stOptions').onclick=()=>open('study')
 $('rawOutputs').onclick=()=>open('pair')
 function study(){
  const selected=current('study'),keys=p=>selected.filter(k=>k.startsWith(p)).map(k=>k.slice(2))
  return {sheets:keys('s-'),metrics:keys('m-')}
 }
 summary()
 return {update,summary,study,files:async m=>{await ready;return current(m)},reset:m=>{delete custom[m];summary()}}
})()
