// Each sample is one biological replicate. Rates are stored as fractions
// and displayed/analyzed in percent. Missing metrics are never coerced to 0.
// The storage validator can reorder fields while normalizing a record.
function sameStudyResult(a,b){
 function equal(x,y){
  if(x===y)return true
  if(!x||!y||typeof x!=='object'||typeof y!=='object')return false
  if(Array.isArray(x))return Array.isArray(y)&&x.length===y.length&&x.every((item,i)=>equal(item,y[i]))
  return !Array.isArray(y)&&Object.keys(x).length===Object.keys(y).length&&Object.keys(x).every(k=>Object.hasOwn(y,k)&&equal(x[k],y[k]))
 }
 return !!a&&!!b&&equal(a,b)
}
const studyModel=(()=>{
 const metrics=[
  {field:'meanSize',key:'size',label:'0 h 细胞大小',unit:'µm²',short:'Cell size',note:'每个样本取 size 表全部 0 h 或单期细胞三维面积的平均值。'},
  {field:'rate',key:'parents',label:'细胞分裂比例',unit:'%',short:'asy / parents',note:'每对样本取 asy 行数 ÷ parents 行数 × 100。分母含未关联的 24 h 细胞，已排除的边缘格不计。'},
  {field:'meanAsy',key:'asy',label:'分裂不对称性',unit:'',short:'Asy',note:'每对样本取全部双后代候选的 |A − B| / (A + B) 均值。没有双后代时留空，单独从此指标排除。'},
  {field:'meanRgr',key:'growth',label:'细胞生长速率',unit:'%/h',short:'RGR',note:'每个母格取（全部后代面积之和 ÷ 母格面积 − 1）÷ 24 h × 100。每对样本取纳入母格的均值，默认按修正后保留的全部关联计算。'}
 ]
 const samFields=[
  ['count','细胞数量','','Cells','统计纳入的完整细胞数。'],
  ['area','SAM 曲面面积','µm²','SAM surface','在确认的选区内按三维表面计算面积。缺少必要的高度数据时留空。'],
  ['projectedArea','SAM 投影面积','µm²','SAM projection','在原图平面按选区轮廓和像素标定计算面积。'],
  ['radius','SAM 等效半径','µm','SAM radius','与选区投影等面积的圆半径，取 √(投影面积 / π)。'],
  ['arc','SAM 穹顶弧度','rad','SAM arc','对有效剖面拟合圆弧，取圆心角均值。有效剖面不足时留空。'],
  ['curvature','SAM 穹顶曲率','µm⁻¹','SAM curvature','对有效剖面拟合圆弧，取曲率绝对值均值。有效剖面不足时留空。']
 ]
 for(const time of [0,1])for(const [source,title,unit,short,note] of samFields){
  metrics.push({field:source+(time?'24':''),key:'sam',source,time,label:(time?'24 h ':'0 h / 单期 ')+title,
   unit,short:short+(time?' 24h':' 0h'),note})
 }
 metrics.push({field:'meanSize24',key:'sam',time:1,label:'24 h 细胞大小',unit:'µm²',short:'Cell size 24h',
  note:'每对样本取 parents 表全部纳入的 24 h 细胞面积均值，边缘排除格不计。'})
 const sheetOptions=[['info','样本信息'],['size','细胞面积 · size'],['parents','亲子关联 · parents'],
  ['asy','不对称性 · asy'],['points','逐样本统计'],['summary','组汇总'],['tests','显著性分析'],
  ['prism','Prism 数据'],['growth','生长速率 · growth'],['edges','边缘排除'],['sam','SAM 明细']]
  .map(([key,label])=>({key,label}))
 // The persisted project contains both layers. A reporting view always
 // contains exactly one layer. Refuse an ambiguous unfiltered project.
 function layerScope(book,layer=book.layer){
  const inferred=layer??book.samples[0]?.result.layer??'L1'
  if(!['L1','L2'].includes(inferred))throw Error('请指定 L1 或 L2 层。')
  const samples=book.samples.filter(s=>(s.result.layer??'L1')===inferred)
  if(!layer&&samples.length!==book.samples.length)throw Error('L1 与 L2 需分开统计，请先选择一个细胞层。')
  return {...book,layer:inferred,samples}
 }
 function metricsFor(book){
  const {samples}=layerScope(book)
  if(!samples.length)return metrics
  const paired=samples.some(s=>s.result.files?.length!==1)
  const single=samples.some(s=>s.result.files?.length===1)
  const sam=samples.some(s=>s.result.sam?.length)
  return metrics.filter(m=>m.key==='sam'?sam&&(!m.time||paired):paired||m.key==='size')
   .map(m=>!single||m.key!=='size'?m:{...m,label:(paired?'0 h / 单期':'单期')+' 细胞大小'})
 }
 const parents=['Label (24 h)','Parent Label (0 h)','自动重叠比例','Area (µm²)','Center X (µm)','Center Y (µm)','Center Z (µm)','状态','复核原因','自动母细胞']
 const columns={
  size:['Label (0 h)','Area (µm²)','Center X (µm)','Center Y (µm)','Center Z (µm)','候选后代数','24 h 编号','提示'],
  parents,
  asy:['Label (0 h)','后代 A','后代 B','A 面积 (µm²)','B 面积 (µm²)','Asy','提示'],
  growth:['Label (0 h)','母格面积 (µm²)','后代编号 (24 h)','后代数','后代总面积 (µm²)','Ratio','时间 (h)','RGR (h⁻¹)','RGR (%/h)'],
  edges:[...parents,'母格面积 (µm²)','面积比','排除原因']
 }
 function value(sample,m){
  const r=sample.result
  if(m.field==='meanSize24'){
   if(!r.parents?.length)return null
   const total=r.parents.reduce((v,row)=>v+(Number.isFinite(row[3])?row[3]:NaN),0)
   return Number.isFinite(total)?total/r.parents.length:null
  }
  const v=m.source?r.sam?.[m.time]?.[m.source]:r[m.field]
  if(!Number.isFinite(v))return null
  return m.field==='rate'||m.field==='meanRgr'?100*v:v
 }
 const label=m=>m.label+(m.unit?' ('+m.unit+')':'')
 const marks='ns  P > 0.05 ｜ *  P ≤ 0.05 ｜ **  P ≤ 0.01 ｜ ***  P ≤ 0.001 ｜ ****  P ≤ 0.0001'
 function report(book,m,method){
  const {samples}=layerScope(book)
  const groups=book.groups.map(g=>({...g,samples:samples.filter(s=>s.groupId===g.id)}))
  const values=groups.map(g=>g.samples.map(s=>value(s,m)))
  return {groups,values,...studyStats.analyze(values,method)}
 }
 function growthLabel(r){
  if(r.files?.length===1)return '单期无 RGR'
  if(!r.growth)return '旧版无 RGR'
  if(r.growthMode==='all')return '全部保留关联'
  return r.growthMode==='manual'?'仅逐组确认':'旧版仅逐组确认'
 }
 return {metrics,metricsFor,layerScope,sheetOptions,columns,value,label,marks,report,growthLabel}
})()
