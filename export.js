const utf=s=>new TextEncoder().encode(s)
const crcTable=Uint32Array.from({length:256},(_,c)=>{for(let i=0;i<8;i++)c=c&1?(c>>>1)^0xedb88320:c>>>1;return c})
async function zip(files,cb=()=>{}){
 let list=[],directory=[],pos=0,size=0
 for(let [name,data] of files){
  cb(name)
  let bytes=typeof data==='string'?utf(data):data instanceof Blob?new Uint8Array(await data.arrayBuffer()):new Uint8Array(data)
  let crc=-1;for(let i=0;i<bytes.length;i++)crc=crcTable[(crc^bytes[i])&255]^(crc>>>8)
  const method=/\.(jpg|xlsx)$/.test(name)?0:8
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
function xlsx(sheets){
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
 ['xl/styles.xml','<styleSheet xmlns="'+ns+'"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.0000"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF125A63"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>']]
 sheets.forEach(([name,rows,widths],i)=>{
  const col=j=>String.fromCharCode(65+j)
  const cols=widths.map((w,k)=>'<col min="'+(k+1)+'" max="'+(k+1)+'" width="'+w+'" customWidth="1"/>').join('')
  const log=name==='复核记录'
  const logHeight=row=>{
   const lines=(v,j)=>String(v??'').split('\n').reduce((sum,s)=>sum+Math.max(1,Math.ceil(s.length*2/(widths[j]-3))),0)
   return Math.min(405,Math.max(...row.map(lines))*18+5)
  }
  const body=rows.map((row,k)=>'<row r="'+(k+1)+'" ht="'+(k?(log?logHeight(row):19):27)+'" customHeight="1">'+row.map((v,j)=>{
   if(v==null)return ''
   let text=typeof v==='string',style=!k?1:log&&text?3:text||Number.isInteger(v)?0:2
   return '<c r="'+col(j)+(k+1)+'" s="'+style+'"'+(text?' t="inlineStr"><is><t>'+esc(v)+'</t></is>':typeof v==='object'?'><f>'+esc(v.formula)+'</f><v>'+v.val+'</v>':'><v>'+v+'</v>')+'</c>'
  }).join('')+'</row>').join('')
  const filter=i&&rows.length>1?'<autoFilter ref="A1:'+col(widths.length-1)+rows.length+'"/>':''
  list.push(['xl/'+pages[i],'<worksheet xmlns="'+ns+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>'+cols+'</cols><sheetData>'+body+'</sheetData>'+filter+'</worksheet>'])
 })
 return zip(list)
}
function summarize(d){
 const groups=new Map(d.early.map(r=>[r.id,[]]))
 for(const r of d.late)if(r.parent)groups.get(r.parent).push(r)
 for(const r of d.early){
  const g=groups.get(r.id)
  r.kids=g.map(c=>c.id)
  r.flags=[...new Set(g.flatMap(c=>c.reasons))].join('、')
  if(g.length===2){let [a,b]=g.map(c=>c.area);r.asy=Math.abs(a-b)/(a+b)}
 }
 d.div=d.early.filter(r=>r.kids.length===2)
 d.linked=d.late.filter(r=>r.parent).length
 d.flagged=d.late.filter(r=>(!r.parent&&!r.manual&&!r.assisted)||r.reasons.length).length
}
function book(d,ims){
 const paired=ims.length===2
 let overview=[['MGX Auto  ·  试用版','选区及分割复核后导出'],['分析状态',!paired?'单期，仅分析面积':d.meta.poor?'整体配准弱，仅保留人工指定的关联':'双期，亲子关系为自动候选'],['0 h 细胞数',d.early.length]]
 if(paired)overview.push(['24 h 细胞数',d.late.length],['已关联的晚期细胞',d.linked],['待核查的晚期细胞',d.flagged],['双后代候选组数',d.div.length],['全局配准相关系数',d.meta.score],['Asy 定义','两个后代的面积之差取绝对值，再除以两者的面积和。'],['解读','未关联或只有一个后代并不能排除分裂。先看 QC 图和 parents 的提示。'])
 overview.push(['面积与坐标','三维三角面面积（µm²）。原图中心为坐标原点，X 向右，Y 向上，Z 向表面。'],['分析范围','自动分割用二维标签中心就近取像素，中心在 SAM 内保留整格。表中三维面积加权质心的投影若越界，会在分割核查中标出。'],['投影','Project Signal 2–4 µm，沿曲面法线取样。去噪只用于分析，不更改原图。'],['参数','分水岭后按壁信号细化两轮。共用边界平滑并修补交汇三角。网格 Z 位置含 +0.9 µm 表面偏移。'])
 if(paired)overview.push(['人工调整','parents 表中人工指定的母细胞优先。自动重叠比例只对应原始算法候选。'],['关联条件','整体相关 ≥ 0.20，重叠中位数 ≥ 0.60，单个晚期细胞重叠 ≥ 0.60。'])
 ims.forEach((im,i)=>{
  let t=i?'24 h':'0 h'
  overview.push([t+' 交汇处修补数',im.meshStats.junctions],[t+' 初次分割细化轮数',im.segStats?.rounds||0],[t+' 仍待核查（已计入）',im.alerts.length],[t+' 空白候选（未计入）',im.pockets.length])
  if(im.localNoise)overview.push([t+' 局部去噪例外','连通亮区锚点（像素） '+im.localNoise.x+', '+im.localNoise.y+'，本区域'+(im.denoise?'保留原状':'修复高度')])
  overview.push([t+' 原文件',im.name],[t+' 图像尺寸',[im.W,im.H,im.L].join(' × ')],[t+' XY 像素（µm）',im.s],[t+' Z 层距（µm）',im.dz],[t+' 层序',im.reverse?'已反向':'按原顺序'],[t+' 选区等效半径（µm）',im.radius],[t+' 标定来源',im.cal],[t+' 自动去噪',im.denoise?'开':'关'],[t+' 手动去噪笔数',im.eraseCount],[t+' 分割修改次数',im.edits])
 })
 let sheets=[['概览',overview,[32,105]],['size',[['Label (0 h)','Area (µm²)','Center X (µm)','Center Y (µm)','Center Z (µm)',...(paired?['候选后代数','24 h 编号','提示']:[])],...d.early.map(r=>[r.id,r.area,...r.center,...(paired?[r.kids.length,r.kids.join(', '),r.flags]:[])])],paired?[16,18,19,19,19,18,24,68]:[16,18,19,19,19]]]
 if(paired){
  sheets.push(['parents',[['Label (24 h)','Parent Label (0 h)','自动重叠比例','Area (µm²)','Center X (µm)','Center Y (µm)','Center Z (µm)','状态','复核原因','自动母细胞'],...d.late.map(r=>[r.id,r.parent,r.overlap,r.area,...r.center,r.manual?(r.parent?(r.autoParent===r.parent?'人工确认':'人工指定'):'人工取消'):r.assisted?(r.parent?'采纳 Agent 指定':'采纳 Agent 取消'):!r.parent?'未关联':r.reasons.length?'待核查':'候选',r.reasons.join('、'),r.autoParent])],[17,23,19,17,18,18,18,17,66,18]])
  sheets.push(['asy',[['Label (0 h)','后代 A','后代 B','A 面积 (µm²)','B 面积 (µm²)','Asy','提示'],...d.div.map((r,i)=>{let k=i+2;return [r.id,...r.kids,...r.kids.map(j=>d.late[j-1].area),{formula:'ABS(D'+k+'-E'+k+')/(D'+k+'+E'+k+')',val:r.asy},r.flags]})],[16,14,14,19,19,15,70]])
 }
 if(d.protocol)overview.push(['提供给 Agent 的复核口径',d.protocol])
 if(d.reviewLog?.length){
  overview.push(['Agent 复核','仅应用人工采纳的草稿。历史编号随重新分割会变化。请以导出时的网格和关联表为准。'])
  sheets.push(['复核记录',[['时间 UTC','版本','案例','复核对象','操作','来源','模型','候选编号','建议','判断理由','需要核查','证据图编号','备注','判断规则快照','逐条核查'],...d.reviewLog],[28,10,18,42,22,16,23,20,42,74,60,30,50,85,85]])
 }
 if(paired){
  const confirmed=d.div.filter(r=>r.kids.every(id=>d.late[id-1].manual))
  overview.push(['人工逐条确认的双后代组',confirmed.length],['统计说明','asy 包含所有双后代候选。asy_confirmed 仅包含两条关系均经人工确认的组。采纳建议不等于逐条人工确认。'])
  sheets.push(['asy_confirmed',[['Label (0 h)','后代 A','后代 B','A 面积 (µm²)','B 面积 (µm²)','Asy','提示'],...confirmed.map(r=>[r.id,...r.kids,...r.kids.map(j=>d.late[j-1].area),r.asy,r.flags])],[16,14,14,19,19,15,70]])
 }
 const checks=[['时间','状态','细胞编号','提示','原图 X (px)','原图 Y (px)','面积 (µm²)']]
 const polygons=[['时间','控制点','原图 X (px)','原图 Y (px)']]
 ims.forEach((im,i)=>{
  const time=i?'24 h':'0 h',rows=i?d.late:d.early
  im.poly.forEach(([x,y],k)=>polygons.push([time,k+1,x,y]))
  for(const {id,flags} of im.alerts){
   const r=rows[id-1]
   checks.push([time,'已计入',id,flags.join('、'),(im.W-1)/2+r.center[0]/im.s,(im.H-1)/2-r.center[1]/im.s,r.area])
  }
  for(const p of im.pockets)checks.push([time,'空白未计入',null,p.reason,p.xs,p.ys,p.area])
 })
 overview.push(['复核定位','SAM 选区与分割核查使用原图像素坐标。左上像素为 (0,0)，Y 向下。空白面积是估算值，不参与统计。'])
 sheets.push(['分割核查',checks,[12,20,16,38,19,19,20]],['SAM 选区',polygons,[12,14,20,20]])
 return xlsx(sheets)
}
