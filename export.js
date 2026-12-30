const utf=s=>new TextEncoder().encode(s)
const crcTable=Uint32Array.from({length:256},(_,c)=>{for(let i=0;i<8;i++)c=c&1?(c>>>1)^0xedb88320:c>>>1;return c})
async function zip(files,cb=()=>{}){
 let list=[],directory=[],pos=0,size=0
 for(let [name,data] of files){
  cb(name)
  let bytes=typeof data==='string'?utf(data):data instanceof Blob?new Uint8Array(await data.arrayBuffer()):new Uint8Array(data)
  let crc=-1;for(let i=0;i<bytes.length;i++)crc=crcTable[(crc^bytes[i])&255]^(crc>>>8)
  const method=/\.(jpg|xlsx|zip)$/.test(name)?0:8
  let packed=method?await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).blob():new Blob([bytes])
  const filename=utf(name)
  function header(isDir){
   const offset=isDir?6:4,a=new Uint8Array((isDir?46:30)+filename.length),v=new DataView(a.buffer)
   v.setUint32(0,isDir?0x02014b50:0x04034b50,true)
   if(isDir){v.setUint16(4,20,true);v.setUint32(42,pos,true)}
   const u=(i,n)=>v.setUint16(offset+i,n,true),d=(i,n)=>v.setUint32(offset+i,n,true)
   u(0,20);u(2,2048);u(4,method)
   const date=new Date()
   u(6,date.getHours()*2048+date.getMinutes()*32+(date.getSeconds()>>1));u(8,(date.getFullYear()-1980)*512+(date.getMonth()+1)*32+date.getDate())
   d(10,~crc);d(14,packed.size);d(18,bytes.length);u(22,filename.length);a.set(filename,isDir?46:30)
   return a
  }
  let entry=header(false),dir=header(true);list.push(entry,packed);directory.push(dir);pos+=entry.length+packed.size;size+=dir.length
 }
 const end=new DataView(new ArrayBuffer(22));end.setUint32(0,0x06054b50,true);end.setUint16(8,files.length,true);end.setUint16(10,files.length,true);end.setUint32(12,size,true);end.setUint32(16,pos,true)
 return new Blob([...list,...directory,end],{type:'application/zip'})
}
function xlsx(sheets,study=false){
 const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships',ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
 const esc=s=>String(s).replace(/[\x00-\x08\x0b-\x0c\x0e-\x1f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
 const types='<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
 const type=(file,t)=>'<Override PartName="/xl/'+file+'" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.'+t+'+xml"/>'
 const rels=arr=>'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+arr.map(([t,path],i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+rel+'/'+t+'" Target="'+path+'"/>').join('')+'</Relationships>'
 const pages=sheets.map((_,i)=>'worksheets/sheet'+(i+1)+'.xml')
 const list=[
 ['[Content_Types].xml',types+type('workbook.xml','sheet.main')+type('styles.xml','styles')+pages.map(p=>type(p,'worksheet')).join('')+'</Types>'],
 ['_rels/.rels',rels([['officeDocument','xl/workbook.xml']])],
 ['xl/workbook.xml','<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets>'+sheets.map(([name],i)=>'<sheet name="'+esc(name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+'</sheets></workbook>'],
 ['xl/_rels/workbook.xml.rels',rels([...pages.map(p=>['worksheet',p]),['styles','styles.xml']])],
 ['xl/styles.xml','<styleSheet xmlns="'+ns+'"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.0000"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF125A63"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>']]
 sheets.forEach(([name,rows,widths],i)=>{
  const col=j=>String.fromCharCode(65+j)
  const cols=widths.map((w,k)=>'<col min="'+(k+1)+'" max="'+(k+1)+'" width="'+w+'" customWidth="1"/>').join('')
  const log=name==='复核记录'
  const logHeight=row=>{
   const lines=(v,j)=>String(v??'').split('\n').reduce((sum,s)=>sum+Math.max(1,Math.ceil(s.length*2/(widths[j]-3))),0)
   return Math.min(405,Math.max(...row.map(lines))*18+5)
  }
  const renderRow=(row,k)=>'<row r="'+(k+1)+'" ht="'+(k?(log?logHeight(row):19):27)+'" customHeight="1">'+row.map((v,j)=>{
   if(v==null)return ''
   let text=typeof v==='string',style=!k?1:v?.percent?4:log&&text?3:text||Number.isInteger(v)||study?0:2
   return '<c r="'+col(j)+(k+1)+'" s="'+style+'"'+(text?' t="inlineStr"><is><t>'+esc(v)+'</t></is>':typeof v==='object'?'><f>'+esc(v.formula)+'</f><v>'+v.val+'</v>':'><v>'+v+'</v>')+'</c>'
  }).join('')+'</row>'
  let count=0,chunk=''
  const body=[]
  for(const row of rows){
   chunk+=renderRow(row,count++)
   if(chunk.length>500000){body.push(new Blob([chunk]));chunk=''}
  }
  if(chunk)body.push(chunk)
  const filter=i&&count>1?'<autoFilter ref="A1:'+col(widths.length-1)+count+'"/>':''
  list.push(['xl/'+pages[i],new Blob(['<worksheet xmlns="'+ns+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>'+cols+'</cols><sheetData>',...body,'</sheetData>'+filter+'</worksheet>'])])
 })
 return zip(list)
}
// MorphoGraphX Geometry/Area: Increasing, Ratio, parent processing Sum.
// The editor represents 0 h and 24 h. Keep ratios and rates unrounded.
function summarize(d){
 const groups=new Map(d.early.map(r=>[r.id,[]]))
 for(const r of d.late)if(r.parent)groups.get(r.parent).push(r)
 d.hours=24
 d.growthMode=d.growthMode??'all'
 if(!['all','manual'].includes(d.growthMode))throw Error('未知的生长速率统计方式。')
 d.excluded=[];d.growth=[]
 for(const r of d.late)delete r.edgeExcluded
 for(const r of d.early){
  const g=groups.get(r.id)
  delete r.asy;delete r.rgr
  if(g.length===1&&d.rim?.has(g[0].id)){
   const ratio=g[0].area/r.area
   if(ratio>=.40&&ratio<=.60){
    const single=g.pop()
    single.edgeExcluded=true
    d.excluded.push(single)
   }
  }
  r.kids=g.map(c=>c.id)
  r.flags=[...new Set(g.flatMap(c=>c.reasons))].join('、')
  if(g.length===2){let [a,b]=g.map(c=>c.area);r.asy=Math.abs(a-b)/(a+b)}
  // Final links and per-link provenance are independent. Never rewrite an
  // automatic or Agent link as a manual one to include it in growth.
  if(g.length&&(d.growthMode==='all'||g.every(c=>c.manual===true))){
   const sum=g.reduce((v,c)=>v+c.area,0),ratio=sum/r.area
   r.rgr=(ratio-1)/d.hours
   d.growth.push([r.id,r.area,r.kids.join(', '),g.length,sum,ratio,d.hours,r.rgr,100*r.rgr])
  }
 }
 d.meanRgr=d.growth.length?d.growth.reduce((v,row)=>v+row[7],0)/d.growth.length:null
 d.excluded.sort((a,b)=>a.id-b.id)
 d.included=d.late.filter(r=>!r.edgeExcluded)
 d.div=d.early.filter(r=>r.kids.length===2)
 d.rate=d.included.length?d.div.length/d.included.length:null
 d.means=[d.early,d.included].filter(a=>a.length).map(a=>a.reduce((sum,r)=>sum+r.area,0)/a.length)
 d.linked=d.included.filter(r=>r.parent).length
 d.flagged=d.included.filter(r=>(!r.parent&&!r.manual&&!r.assisted)||r.reasons.length).length
}
// Use the exact same included cells and final parent assignments for the
// single analysis workbook and the local experiment library.
function parentRow(r){
 return [r.id,r.parent,r.overlap,r.area,...r.center,r.manual?(r.parent?(r.autoParent===r.parent?'人工确认':'人工指定'):'人工取消'):r.assisted?(r.parent?'采纳 Agent 指定':'采纳 Agent 取消'):!r.parent?'未关联':r.reasons.length?'待核查':'候选',r.reasons.join('、'),r.autoParent]
}
function edgeRows(d){
 return d.excluded.map(r=>{
  const area=d.early[r.parent-1].area
  return [...parentRow(r),area,r.area/area,'24 h 外圈唯一后代，面积为母格的 40%–60%，可能漏选另一后代']
 })
}
function measurementSheets(d,paired){
 const sheets=[['size',[[paired?'Label (0 h)':'Label','Area (µm²)','Center X (µm)','Center Y (µm)','Center Z (µm)',...(paired?['候选后代数','24 h 编号','提示']:[])],...d.early.map(r=>[r.id,r.area,...r.center,...(paired?[r.kids.length,r.kids.join(', '),r.flags]:[])])],paired?[16,18,19,19,19,18,24,68]:[16,18,19,19,19]]]
 if(paired){
  sheets.push(['parents',[['Label (24 h)','Parent Label (0 h)','自动重叠比例','Area (µm²)','Center X (µm)','Center Y (µm)','Center Z (µm)','状态','复核原因','自动母细胞'],...d.included.map(parentRow)],[17,23,19,17,18,18,18,17,66,18]])
  sheets.push(['asy',[['Label (0 h)','后代 A','后代 B','A 面积 (µm²)','B 面积 (µm²)','Asy','提示'],...d.div.map((r,i)=>{let k=i+2;return [r.id,...r.kids,...r.kids.map(j=>d.late[j-1].area),{formula:'ABS(D'+k+'-E'+k+')/(D'+k+'+E'+k+')',val:r.asy},r.flags]})],[16,14,14,19,19,15,70]])
 }
 return sheets
}
function studySnapshot(d,ims,hashes){
 const paired=ims.length===2
 const [size,parents=[],asy=[]]=measurementSheets(d,paired).map(([,rows])=>
  rows.slice(1).map(row=>row.map(v=>v?.val??v??null)))
 return {...(d.layer==='L2'?{layer:d.layer,layerInfo:d.layerInfo}:{}),key:hashes.join(':'),files:ims.map(im=>im.name),size,parents,asy,
  ...(d.sam?{sam:d.sam}:{}),
  ...(paired?{growthMode:d.growthMode,growth:d.growth,meanRgr:d.meanRgr,hours:d.hours,edges:edgeRows(d),...(d.provisional?{provisional:true}:{})}:{}),
  meanSize:d.means[0],rate:d.rate,meanAsy:asy.length?asy.reduce((s,r)=>s+r[5],0)/asy.length:null,poor:!!d.meta.poor}
}
function book(d,ims,outputs){
 const paired=ims.length===2
 let overview=[['MGX Auto  ·  试用版',d.provisional?'批量自动分析，选区、分割与关联均待人工复核':'选区及分割复核后导出'],['分析状态',!paired?'单个样本，测量 SAM 和细胞形态':d.meta.poor?'整体配准弱，仅保留人工指定的关联':'双期，亲子关系为自动候选'],[paired?'0 h 细胞数':'细胞数',d.early.length]]
 if(paired)overview.push(['24 h 细胞数',d.included.length],['已关联的晚期细胞',d.linked],['待核查的晚期细胞',d.flagged],['双后代候选组数',d.div.length],['全局配准相关系数',d.meta.score],['Asy 定义','两个后代的面积之差取绝对值，再除以两者的面积和。'],['解读','未关联或只有一个后代并不能排除分裂。先看 QC 图和 parents 的提示。'])
 overview.push([paired?'0 h 平均细胞面积（µm²）':'平均细胞面积（µm²）',{formula:'AVERAGE(size!B2:B'+(d.early.length+1)+')',val:d.means[0]}])
 if(paired)overview.push(['24 h 平均细胞面积（µm²）',d.included.length?{formula:'AVERAGE(parents!D2:D'+(d.included.length+1)+')',val:d.means[1]}:null],
  ['细胞分裂比例（asy / parents）',d.included.length?{formula:'IFERROR(COUNT(asy!A:A)/COUNT(parents!A:A),0)',val:d.rate,percent:true}:null],
  ['比例口径','asy 的双后代候选组数 / parents 的全部纳入行数，含未关联格，均不含表头。两期各自独立计算平均面积。'],
  ['两格对应一格（待核查）',d.conflicts.length],['跨期核查状态',d.meta.poor?'配准不可靠，跳过两格对应一格检查。':'按双向重叠与 0 h 共边检查，冲突不自动指定母格。'])
 overview.push(['面积与坐标','三维三角面面积（µm²）。原图中心为坐标原点，X 向右，Y 向上，Z 向表面。'],['分析范围','只计入实际网格投影轮廓全部在 SAM 圈内的完整细胞。越线的整格排除，不裁切。'],['投影',d.layer==='L2'?'沿 L2 自身法线从原始荧光堆栈取样。详见 L2 界面核查。':'Project Signal 2–4 µm，沿曲面法线取样。去噪只用于分析，不更改原图。'],['参数','分水岭后按壁信号细化两轮。共用边界平滑并修补交汇三角。'+(d.layer==='L2'?'网格 Z 为独立重建的 L2 界面。':'网格 Z 位置含 +0.9 µm 表面偏移。')])
 if(paired)overview.push(['人工调整','parents 表中人工指定的母细胞优先。自动重叠比例只对应原始算法候选。'],['关联条件','整体相关 ≥ 0.20，重叠中位数 ≥ 0.60，单个晚期细胞重叠 ≥ 0.60。'])
 ims.forEach((im,i)=>{
  let t=paired?(i?'24 h':'0 h'):'单期'
  if(d.layer==='L2')overview.push([t+' 初筛缺少界面高度排除',im.segStats?.missingLayer||0])
  overview.push([t+' 交汇处修补数',im.meshStats.junctions],[t+' 初次分割细化轮数',im.segStats?.rounds||0],[t+' 仍待核查（已计入）',im.alerts.length],[t+' 空白候选（未计入）',im.pockets.length])
  overview.push([t+' 初筛越界排除',im.segStats?.excluded||0],[t+' 微小格复查',im.segStats?.tinyReviewed||0],
   [t+' 表面方向',im.reverse?'从末层看':'从首层看'],
   [t+' 方向选择',im.orientation?.requested==='auto'?'自动':'手动'],[t+' 首层侧 / 末层侧评分',[im.orientation?.topScore,im.orientation?.bottomScore].join(' / ')],
   [t+' 投影提示',[im.orientation?.warning,im.surfaceInfo?.warning,!im.customOutline&&im.domeInfo?.warning].filter(Boolean).join(' ')||'无'])
  const info=im.surfaceInfo,fit=im.domeInfo
  if(info)overview.push([t+' 自适应阈值倍数',info.scale],[t+' 局部阈值 P10 / P50 / P90',[info.p10,info.p50,info.p90].join(' / ')],
   [t+' 中央表面覆盖比例',info.coverage],[t+' 局部弱信号修复次数',info.restored],[t+' 过滤异常像素列',info.rejected])
  if(fit&&d.layer!=='L2'){
   overview.push([t+' SAM 边界来源',im.customOutline?'手动或已采纳的调整':fit.method==='manual-radius'?'指定半径':fit.method==='valley'?'公共参考半径与局部谷底（0.9）':'备用范围，需人工复核'])
   if(fit.method==='valley')overview.push([t+' 自动谷底支持比例',fit.coverage],[t+' 自动边界最大缺谷跨度（°）',fit.largestGapDeg],
    [t+' 自动边界最短 / 最长径向距离（µm）',[fit.minRadius,fit.maxRadius].map(v=>v?.toFixed(2)).join(' / ')],
    [t+' 自动选区参考壁纹理',fit.textureUsed?'是':'否'])
  }
  if(im.localNoise)overview.push([t+' 局部去噪例外','连通亮区锚点（像素） '+im.localNoise.x+', '+im.localNoise.y+'，本区域'+(im.denoise?'保留原状':'修复高度')])
  overview.push([t+' 原文件',im.name],[t+' 图像尺寸',[im.W,im.H,im.L].join(' × ')],[t+' XY 像素（µm）',im.s],[t+' Z 层距（µm）',im.dz],[t+' 层序',im.reverse?'已反向':'按原顺序'],[t+' 选区等效半径（µm）',im.radius],[t+' 标定来源',im.cal],[t+' 自动去噪',im.denoise?'开':'关'],[t+' 手动去噪笔数',im.eraseCount],[t+' 分割修改次数',im.edits])
 })
 if(d.sampleName)overview.splice(1,0,['样本名称',d.sampleName])
 let sheets=[['概览',overview,[32,105]],...measurementSheets(d,paired)]
 if(d.layer==='L2'){
  overview.splice(1,0,['分析层','L2 · 自适应层间界面（2.5D）'])
  overview.push(['置信度','低置信为待核查区域，不是准确率。无可用投影的区域不自动分割。低置信细胞在复核后按当前保留结果计入。'])
  const control=[['时间','投影中心 (µm)','全宽 (µm)','有效覆盖率','低置信占选区','无效占选区','修正数','初始选区层间距中位数 (µm)']]
  const fixes=[['时间','顺序','原图 X (px)','原图 Y (px)','半径 (µm)','向内 Z 调整 (µm)']]
  d.layerInfo.forEach((v,i)=>{
   const name=paired?(i?'24 h':'0 h'):'单期'
   control.push([name,v.depth,v.thickness,v.coverage,v.lowConfidence,1-v.coverage,v.corrections,v.medianDepth])
   ims[i].l2Settings.patches.forEach((p,k)=>fixes.push([name,k+1,p.x,p.y,p.radius,p.delta]))
  })
  sheets.push(['L2 界面核查',control,[12,20,18,18,20,20,15,32]])
  if(fixes.length>1)sheets.push(['L2 局部修正',fixes,[12,10,18,18,16,24]])
 }
 if(d.protocol)overview.push(['提供给 Agent 的复核口径',d.protocol])
 if(d.reviewLog?.length){
  overview.push(['Agent 复核','仅应用人工采纳的草稿。历史编号随重新分割会变化。请以导出时的网格和关联表为准。'])
  sheets.push(['复核记录',[['时间 UTC','版本','案例','复核对象','操作','来源','模型','候选编号','建议','判断理由','需要核查','证据图编号','备注','判断规则快照','逐条核查'],...d.reviewLog],[28,10,18,42,22,16,23,20,42,74,60,30,50,85,85]])
 }
 if(paired){
  overview.push(['24 h 分割总数',d.late.length],['24 h 外圈排除数',d.excluded.length],
   ['外圈排除','只排除 24 h 最外圈、唯一对应后代、面积为 0 h 母格 40%–60% 的格。详见边缘排除。保留原网格编号和 0 h 面积。'],
   ['生长时间间隔（h）',d.hours],['生长速率母格数',d.growth.length],
   ['平均生长速率（%/h）',d.growth.length?{formula:'AVERAGE(growth!I2:I'+(d.growth.length+1)+')',val:d.meanRgr*100}:null],
   ['生长速率纳入方式',d.growthMode==='manual'?'仅逐组人工确认或指定':d.provisional?'批量自动候选，按全部当前关联预计算，待复核':'导出时统一确认全部当前关联，含保留的自动关联和已应用的 Agent 关联'],
   ['生长速率说明','每个母格只计一次。RGR = (后代总面积 / 母格面积 − 1) / 时间间隔。未关联、已解除和边缘排除的后代不计。无合格母格时留空。'])
  if(d.fileKey)overview.push(['原图 SHA-256（0 h / 24 h）',d.fileKey])
  const confirmed=d.div.filter(r=>r.kids.every(id=>d.late[id-1].manual))
  overview.push(['人工逐条确认的双后代组',confirmed.length],['统计说明','asy 包含所有双后代候选。asy_confirmed 仅包含两条关系均经人工确认的组。采纳建议不等于逐条人工确认。'])
  sheets.push(['asy_confirmed',[['Label (0 h)','后代 A','后代 B','A 面积 (µm²)','B 面积 (µm²)','Asy','提示'],...confirmed.map(r=>[r.id,...r.kids,...r.kids.map(j=>d.late[j-1].area),r.asy,r.flags])],[16,14,14,19,19,15,70]])
 }
 const diagnostics=[['时间','控制点','边界依据','X (px)','Y (px)','距估计顶点 (µm)']]
 const checks=[['时间','状态','细胞编号','提示','原图 X (px)','原图 Y (px)','面积 (µm²)']]
 const polygons=[['时间','控制点','原图 X (px)','原图 Y (px)']]
 ims.forEach((im,i)=>{
  const time=paired?(i?'24 h':'0 h'):'单期',rows=i?d.late:d.early
  im.poly.forEach(([x,y],k)=>{
   polygons.push([time,k+1,x,y])
   const d=im.domeInfo
   const origin=im.layer==='L2'?(im.customOutline?'L2 独立调整':'继承 L1 选区'):im.inferred?.[k]?'参考半径推算，待核对':im.customOutline?'已调整':d?.method==='manual-radius'?'手填半径':d?.method!=='valley'?'备用范围':d.interpolated?.[k]?'参考半径推算，待核对':'参考半径与局部谷底'
   diagnostics.push([time,k+1,origin,x,y,d?.method==='valley'?Math.hypot(x-d.peakX,y-d.peakY)*im.s:null])
  })
  for(const {id,flags} of im.alerts){
   const r=rows[id-1]
   checks.push([time,r.edgeExcluded?'边缘排除':'已计入',id,flags.join('、'),(im.W-1)/2+r.center[0]/im.s,(im.H-1)/2-r.center[1]/im.s,r.area])
  }
  for(const p of im.pockets)checks.push([time,'空白未计入',null,p.reason,p.xs,p.ys,p.area])
 })
 overview.push(['复核定位','SAM 选区与分割核查使用原图像素坐标。左上像素为 (0,0)，Y 向下。空白面积是估算值，不参与统计。'])
 sheets.push(['分割核查',checks,[12,20,16,38,19,19,20]],['SAM 选区',polygons,[12,14,20,20]])
 if(paired)sheets.push(['跨期核查',[['0 h 编号 A','0 h 编号 B','24 h 编号','A 落入比例','B 落入比例','合计覆盖晚期比例','复核建议','最终母格'],
  ...d.conflicts.map(p=>[p.a,p.b,p.late,p.coverA,p.coverB,p.share,p.reason,d.late[p.late-1].parent])],[14,14,14,16,16,23,60,14]])
 if(ims.some(im=>im.surfaceInfo)){
  overview.push(['表面指标说明','阈值为原图灰度。中央表面覆盖比例按宽高各居中 40% 的范围抽样。覆盖率与谷底支持比例不代表准确率。'])
  sheets.push(['边界核查',diagnostics,[12,12,26,18,18,26]])
 }
 if(paired){
  const growth=d.growth.map((row,i)=>{
   const k=i+2,a=row.slice()
   a[5]={formula:'E'+k+'/B'+k,val:row[5]}
   a[7]={formula:'(F'+k+'-1)/G'+k,val:row[7]}
   a[8]={formula:'100*H'+k,val:row[8]}
   return a
  })
  sheets.push(['growth',[['Label (0 h)','母格面积 (µm²)','后代编号 (24 h)','后代数','后代总面积 (µm²)','Ratio','时间 (h)','RGR (h⁻¹)','RGR (%/h)'],...growth],[16,21,28,12,24,18,14,18,18]],
   ['边缘排除',[['Label (24 h)','Parent Label (0 h)','自动重叠比例','Area (µm²)','Center X (µm)','Center Y (µm)','Center Z (µm)','状态','复核原因','自动母细胞','母格面积 (µm²)','面积比','排除原因'],...edgeRows(d)],[17,23,19,17,18,18,18,17,42,18,20,14,68]])
 }
 if(d.sam){
  overview.push(['SAM 测量','曲面面积取确认选区内的三维表面面积。圆形等效半径 = √(投影面积 / π)。穹顶弧度取过形心剖面的拟合圆心角均值。高度或有效剖面不足的指标留空。'])
  sheets.push(['SAM 测量',[['样本名称','时间','细胞数量','平均细胞面积 (µm²)','SAM 曲面面积 (µm²)','SAM 投影面积 (µm²)','圆形等效半径 (µm)','穹顶弧度 (rad)','圆心角 (°)','穹顶曲率 (µm⁻¹)','有效剖面数'],
   ...d.sam.map((m,i)=>[d.sampleName||ims[0].name,paired?(i?'24 h':'0 h'):'单期',m.count,d.means[i]??null,m.area,m.projectedArea,m.radius,m.arc,m.arc==null?null:m.arc*180/Math.PI,m.curvature,m.profiles])],[32,12,14,25,25,25,23,21,17,21,14]])
 }
 // The overview remains readable when the user omits supporting worksheets.
 if(outputs?.some(k=>k.startsWith('x-'))){
  const section={'SAM 测量':'sam',size:'size',parents:'parents','边缘排除':'parents',asy:'asy',asy_confirmed:'asy',growth:'growth'}
  sheets=sheets.filter(([name])=>name==='概览'||name.startsWith('L2 ')||outputs.includes('x-'+(section[name]||'review')))
  const kept=new Set(sheets.map(([name])=>name))
  for(const row of overview){
   const metric=row[1]
   if(metric?.formula&&[...metric.formula.matchAll(/([a-z]+)!/g)].some(([,ref])=>!kept.has(ref))){
    row[1]=metric.percent?{...metric,formula:String(metric.val)}:metric.val
   }
  }
 }
 return xlsx(sheets)
}
