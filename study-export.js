// Split long detail tables without materializing an extra array of every
// cell. A sheet may end in the middle of a sample. Repeat its headings.
function studyDetailSheets(samples,key,name,head,widths,groupName,limit=1048575){
 const sheets=[]
 function* rows(parts){
  yield ['实验组','样本名',...head]
  for(const [s,start,end] of parts){
   const group=groupName(s.groupId),data=s.result[key]
   for(let i=start;i<end;i++)yield [group,s.name,...data[i]]
  }
 }
 let used=0,parts=[]
 function finish(){
  sheets.push([name+(sheets.length?' '+(sheets.length+1):''),rows(parts),widths])
  used=0;parts=[]
 }
 for(const s of samples){
  const n=s.result[key]?.length||0
  for(let i=0;i<n;){
   if(used===limit)finish()
   const count=Math.min(limit-used,n-i)
   parts.push([s,i,i+count])
   used+=count;i+=count
  }
 }
 finish()
 return sheets
}

// One selected project. Raw worksheets and statistical endpoints are
// independent choices. Neither selection modifies the saved records.
function studyWorkbook(book,methods={},options={}){
 const {columns,value,label,marks,report,metricsFor}=studyModel
 book=studyModel.layerScope(book)
 const l2=book.layer==='L2'
 const groups=book.groups,names=new Map(groups.map(g=>[g.id,g.name])),groupName=id=>names.get(id)
 const samples=book.samples.filter(s=>names.has(s.groupId))
 const paired=samples.some(s=>s.result.files.length===2)
 const single=samples.some(s=>s.result.files.length===1)
 const hasSam=samples.some(s=>s.result.sam?.length)
 const chosen=key=>options.sheets==null||options.sheets.includes(key)
 const metrics=metricsFor({samples}).filter(m=>options.metrics==null||options.metrics.includes(m.field))
 const selected=field=>metrics.some(m=>m.field===field)
 const notes=[
  ['MGX Auto · 实验统计','导出说明'],
  ['项目',book.name||''],
  ['细胞层',book.layer],
  ...(l2?[
   ['L2 投影','深度与厚度沿 L2 界面自身法线测量。层间距为初始选区中沿 L1 法线估计的界面距离中位数。各时点的投影参数与校正次数可在样本信息和 SAM 明细中查看。'],
   ['L2 置信度','覆盖率和低置信比例的分母均为选区像素数。低置信比例只统计已覆盖但置信度偏低的点。未覆盖位置不计作低置信点。']
  ]:[]),
  ['范围','仅包含本次选择的样本。按样本顺序导出，各指标分别检验，每个单期样本或每对时序样本为一个独立重复。'],
  ...metrics.map(m=>[label(m),m.note]),
  ['明细','明细工作表保留纳入记录与原始编号。指标选择只影响逐样本统计、组汇总、显著性分析和 Prism 表。'],
  ...(paired?[
   ['边缘排除','24 h 外圈疑似缺失另一个后代的单格单列于「边缘排除」，从 parents 中剔除，编号保留。母格不参与生长速率统计。'],
   ['纳入方式','全部保留关联包含保留的自动关联、人工修正与已应用的 Agent 关联。仅逐组确认要求全部后代均经人工确认或指定。两种方式均排除无关联、已解除和边缘排除格。'],
   ['历史数据','旧版记录保留原有统计，补算后按全部保留关联统计。生长速率的零值和负值均计入。'],
   ['复核','双后代包含所有 asy 记录，未限定为人工确认。弱配准样本保留在统计中，请对照单样本结果。原始重叠比例使用 0–1。']
  ]:[]),
  ...(paired&&single?[['单期样本','单期与 0 h 合并统计早期指标。单期不参与时序指标和 24 h 指标的计算。']]:[]),
  ...(hasSam?[['SAM','面积、半径和穹顶形态按确认的选区计算。过投影形心的 18 个方向中，少于 9 条有效剖面时不报告弧度和曲率。历史记录缺少的选区信息留空。']]:[]),
  ['检验','两组采用双侧检验。三组及以上报告总体检验和全部两两比较。每项指标内用 Holm 校正，显著性标记取校正后 P 值。'],
  ['显著性',marks],['缺失值','空白表示无该指标或无法计算。SD 为样本标准差，SEM = SD / √n。'],
  ['Prism','每个 Prism 表的一列为一组，每个数值为一个样本。各列按组内顺序排列，行之间不配对。']
 ]
 const parameters=['投影深度 (µm)','投影厚度 (µm)','覆盖率 (%)','低置信比例 (%)','局部修正次数','层间距中位数 (µm)']
 const times=paired?[single?'0 h / 单期':'0 h','24 h']:['单期']
 const metadata=l2?times.flatMap(t=>parameters.map(k=>t+' '+k)):[]
 const projection=row=>row?[row.depth,row.thickness,100*row.coverage,100*row.lowConfidence,row.corrections,row.medianDepth]:parameters.map(()=>null)
 const info=[['实验组','样本名',single?'0 h / 单期文件':'0 h 文件','24 h 文件','初次保存 UTC','最后更新 UTC','配准提示','样本 ID','原始文件 SHA-256','项目','分析模式','组容量',...(l2?['细胞层',...metadata]:[])]]
 // With all endpoints selected the original paired columns stay in A:M.
 // A maximum of 13 additional columns fits the XLSX writer's A:Z range.
 const columnsForPoints=[
  ['size 行数',15,'meanSize',r=>r.size.length],
  ['asy 行数',15,'rate',r=>r.asy.length],
  ['parents 行数',17,'rate',r=>r.parents.length],
  ...metrics.filter(m=>m.key!=='sam'&&m.key!=='growth').map(m=>[label(m),27,m.field,(_,s)=>value(s,m)]),
  ['说明',60,null,r=>{
   const remarks=[]
   if(r.provisional)remarks.push('批量自动候选，待复核')
   if(r.files.length===1)return [...remarks,'单期样本'].join('。')
   if(selected('meanAsy')&&!r.asy.length)remarks.push('无双后代，Asy 缺失')
   if(selected('rate')&&!r.parents.length)remarks.push('无可计入的 24 h 细胞，分裂比例缺失')
   if(selected('meanRgr')){
    if(!r.growth)remarks.push('旧版记录，未分析 RGR 和边缘排除')
    else{
     remarks.push('RGR · '+studyModel.growthLabel(r))
     if(!r.growth.length)remarks.push(r.parents.some(row=>row[1]!=null)?'无逐组确认的完整关联':'无可计入的关联')
    }
   }
   return remarks.join('。')
  }],
  ...metrics.filter(m=>m.key==='growth').map(m=>[label(m),26,m.field,(_,s)=>value(s,m)]),
  ['有效母格数',18,'meanRgr',r=>r.growth?.length],
  ['边缘排除数',18,'meanRgr',r=>r.edges?.length],
  ['间隔 (h)',15,'meanRgr',r=>r.hours],
  ...metrics.filter(m=>m.key==='sam').map(m=>[label(m),33,m.field,(_,s)=>value(s,m)])
 ].filter(([, ,field])=>!field||selected(field))
 const points=[['实验组','样本名',...columnsForPoints.map(([name])=>name)]]
 const mean24=studyModel.metrics.find(m=>m.field==='meanSize24')
 const sam=[['实验组','样本名','时点','细胞数量','SAM 曲面面积 (µm²)','SAM 投影面积 (µm²)','SAM 等效半径 (µm)','SAM 穹顶弧度 (rad)','SAM 穹顶曲率 (µm⁻¹)','有效剖面数','文件名','平均细胞面积 (µm²)','圆心角 (°)',...(l2?['细胞层',...parameters]:[])]]
 for(const s of samples){
  const r=s.result,head=[groupName(s.groupId),s.name],one=r.files.length===1
  info.push([...head,r.files[0],r.files[1],s.createdAt,s.updatedAt,r.poor?'配准弱，需复核':'',s.id,r.key,
   book.name,one?'单期':'时序',groups.find(g=>g.id===s.groupId).capacity,
   ...(l2?[book.layer,...times.flatMap((_,i)=>projection(r.layerInfo[i]))]:[])])
  points.push([...head,...columnsForPoints.map(([, ,field,get])=>
   one&&['rate','meanRgr','meanAsy'].includes(field)?null:get(r,s))])
  for(const [i,file] of r.files.entries()){
   const m=r.sam?.[i]
   sam.push([...head,one?'单期':i?'24 h':'0 h',m?.count,m?.area,m?.projectedArea,m?.radius,m?.arc,m?.curvature,m?.profiles,file,
    i?value(s,mean24):r.meanSize,m?.arc==null?null:m.arc*180/Math.PI,...(l2?[book.layer,...projection(r.layerInfo[i])]:[])])
  }
 }
 const summary=[['指标','实验组','样本数','有效 n','缺失数','Mean','SD','SEM','最小值','Q1','中位数','Q3','最大值']]
 const tests=[['指标','比较','组 A','组 B','方法','统计量','原始 P','校正','校正后 P','显著性','说明']]
 const prism=[]
 for(const m of metrics){
  if(!chosen('summary')&&!chosen('tests')&&!chosen('prism'))break
  const {values,summaries,overall,pairs}=report(book,m,chosen('tests')?methods[m.field]:'parametric')
  for(const [i,s] of summaries.entries()){
   const count=values[i].length
   summary.push([label(m),groups[i].name,count,s.n,count-s.n,s.mean,s.sd,s.sem,s.min,s.q1,s.median,s.q3,s.max])
  }
  if(overall)tests.push([label(m),'总体',null,null,overall.name,overall.stat,overall.p,'无',null,studyStats.stars(overall.p),overall.note])
  if(groups.length===1)tests.push([label(m),'单组',groups[0].name,null,null,null,null,null,null,null,'至少需要两个实验组'])
  for(const p of pairs)tests.push([label(m),'两两比较',groups[p.i].name,groups[p.j].name,p.name,p.stat,p.p,
   groups.length>=3?'Holm':'无',p.adjusted,p.stars,p.note])
  const data=[groups.map(g=>g.name)]
  for(let i=0;i<Math.max(...values.map(v=>v.length));i++)data.push(values.map(v=>v[i]??null))
  const unit=m.unit==='%/h'?'%·h⁻¹':m.unit
  prism.push(['Prism '+m.short.replace(' / ','-')+(unit?' ('+unit+')':''),data,groups.map(()=>28)])
 }
 const sheets=[['说明',notes,[32,110]]]
 function detail(key,name,widths){
  if(!chosen(key))return
  let head=columns[key]
  if(key==='size'&&single){
   if(!paired){head=head.slice(0,5);widths=widths.slice(0,7)}
   head=['Label (0 h / 单期)',...head.slice(1)]
   widths[2]=24
  }
  sheets.push(...studyDetailSheets(samples,key,name,head,widths,groupName))
 }
 if(chosen('info'))sheets.push(['样本信息',info,[20,24,32,32,29,29,24,42,48,24,16,14,...(l2?[12,...metadata.map(()=>35)]:[])]])
 detail('size','size',[20,24,17,21,20,20,20,16,22,50])
 if(paired){
  detail('parents','parents',[20,24,17,23,19,20,20,20,20,17,55,18])
  detail('asy','asy',[20,24,17,14,14,20,20,20,55])
 }
 if(metrics.length&&chosen('points'))sheets.push(['逐样本统计',points,[20,24,...columnsForPoints.map(([,w])=>w)]])
 if(metrics.length&&chosen('summary'))sheets.push(['组汇总',summary,[34,22,15,13,13,20,20,20,20,20,20,20,20]])
 if(metrics.length&&chosen('tests'))sheets.push(['显著性分析',tests,[34,16,22,22,38,21,24,14,24,15,68]])
 if(chosen('prism'))sheets.push(...prism)
 if(paired){
  detail('growth','growth',[20,24,17,21,30,15,26,20,14,22,22])
  detail('edges','边缘排除',[20,24,17,23,19,20,20,20,20,17,55,18,20,24,60])
 }
 if(hasSam&&chosen('sam'))sheets.push(['SAM 明细',sam,[20,24,12,14,26,26,26,26,26,16,32,26,20,...(l2?[12,...parameters.map(()=>24)]:[])]])
 if(sheets.length===1&&options.sheets?.length)throw Error('所选工作表或指标不适用于当前样本。请调整导出设置，例如勾选「样本信息」或「细胞面积 · size」。')
 return xlsx(sheets,true)
}
self.onmessage=async({data:{book,methods,options,archives}})=>{
 try{self.postMessage({blob:archives?await zip(archives):await studyWorkbook(book,methods,options)})}
 catch(e){self.postMessage({error:e.message||'表格生成失败，请分组导出。'})}
}
