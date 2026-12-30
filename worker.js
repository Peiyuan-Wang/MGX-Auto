let ims=[],config={},rawFiles=[],inputHashes=[],layerCache=null
const report=(text,progress)=>self.postMessage({text,progress:Math.round(progress)})
async function projection(i,settings,hashes){
 const f=rawFiles[i],opts={...config,...settings}
 const update=(msg,x=0)=>!opts.draft&&report((i?'24':'0')+' h  ·  '+msg,hashes?(i+x)*96/rawFiles.length:x*98)
 update('读取原图')
 must(f.size<1100000000,'单个文件需要小于 1.1 GB。')
 let buf=await f.arrayBuffer()
 if(hashes){
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buf)),v=>v.toString(16).padStart(2,'0')).join('')
  must(!hashes.includes(hash),'两份文件内容完全一样，请检查时间点。');hashes.push(hash)
 }
 const stack=calibrate(/\.czi$/i.test(f.name)?readCZI(buf):await readTIFF(buf),opts)
 buf=null
 if(hashes){
  try{previewStacks[i]=makePreviewStack(stack)}catch{previewStacks[i]=null}
 }
 let im=projectVol(stack,opts,(m,x)=>update(m,.05+x*.82))
 update('沿法线投影 2–4 µm',.9)
 Object.assign(im,{name:f.name,denoise:opts.denoise,cal:'XY '+(opts.xy?'手动填写':'文件')+'  /  Z '+(opts.z?'手动填写':'文件')})
 let poly=propose(im,opts)
 if(opts.draft)surfaceDraft={i,original:ims[i],im,scale:opts.thresholdScale}
 else {surfaceDraft=null;ims[i]=im}
 return projectionPayload(im,poly,opts.order,!!hashes||opts.newDirection||opts.draft)
}
function grid(i,labels,poly){
 const im=ims[i],seg=labels?packLabels(im,labels):segment(im,{...config,poly})
 const g=checkedMesh(im,im.layer==='L2'?supportedL2Cells(im,seg,!labels):seg,poly,!labels)
 if(im.layer==='L2')markL2Cells(im,g)
 return g
}
function previewOf(g){
 const {labels,dropped=[],pockets=[],meshStats,segStats}=g.seg
 return {labels,dropped,pockets,meshStats,segStats,cells:g.rows.map(({id,area,xy,center})=>{
  const c=g.seg.cells[id-1]
  return {id,area,xy,center,flags:c.flags||[],lattice:skippedOutline(c.list,g.W)}
 })}
}
function analyse({frames}){
 const cells=frames.map(({labels,poly},i)=>{
  report((i?'24':'0')+' h  ·  '+(labels?'检查修改后的轮廓':'分割选区内的细胞'),i*16+2)
  let g=grid(i,labels,poly)
  return {...previewOf(g),rows:g.rows}
 })
 let result={early:cells[0].rows,late:[],meta:{}}
 if(cells.length===2){
  report('配准两个时间点',35)
  try{result=track(...cells.map(c=>c.rows),(m,x)=>report(m,36+x*.62),partial=>checkTwoToOne(partial,cells,ims[0]))}
  catch(e){
   result.meta={poor:true,score:null};result.late=cells[1].rows
   for(let r of result.late){r.parent=null;r.overlap=null;r.reasons=['配准失败，未分配母细胞']}
  }
 }
 const conflicts=result.conflicts||[]
 const links=result.late.map(({id,parent,best,overlap,second,secondOverlap,bestCover,cover,growth,reasons})=>({id,parent,best,overlap,second,secondOverlap,bestCover,cover,growth,reasons}))
 // Aligned paths share the early frame's normalized, tilt-corrected coordinates.
 if(cells.length===2&&result.meta.score!=null){
  for(let c of cells)for(let r of c.rows)c.cells[r.id-1].aligned=r.path
 }
 for(let c of cells)delete c.rows
 // Keep just the exterior IDs for the live preview and compressed batch cache.
 const rim=cells.length===2?[...exteriorLabels(ims[1],cells[1].labels)]:[]
 return {cells,links,conflicts,meta:result.meta,rim}
}
function modify({i,labels,mode,points,poly}){
 report('沿局部细胞壁更新分割',10)
 const im=ims[i],opts={mask:scanPoly(im,poly)}
 const changed=mode==='insert'?insertCell(im,labels,points,opts.mask):mode==='bend'?bendCellLabels(im,labels,points,opts):correct(im,labels,mode,points,opts)
 report('检查网格和闭合轮廓',60)
 const g=grid(i,changed,poly)
 const modified=new Set(),mapping={}
 for(let j=0;j<labels.length;j++)if(labels[j]!==changed[j]){modified.add(labels[j]);modified.add(changed[j])}
 g.seg.cells.forEach((c,k)=>{if(!modified.has(c.sourceId))mapping[c.sourceId]=k+1})
 return {cell:previewOf(g),mapping,affected:g.seg.cells.flatMap((c,k)=>modified.has(c.sourceId)?[k+1]:[])}
}
// Dry-run the same correction and mesh validation as the editor. Return only
// affected contours. The old image and label buffer remain untouched.
function previewEdits({i,labels,poly,actions,locked=[],gaps=[]}){
 const im=ims[i],mask=scanPoly(im,poly),proposals=[]
 for(const [index,{mode,points}] of actions.entries()){
  try{
   const changed=mode==='insert'?insertCell(im,labels,points,mask):correct(im,labels,mode,points,{mask}),ids=new Set()
   for(let j=0;j<changed.length;j++)if(changed[j]!==labels[j]){ids.add(labels[j]);ids.add(changed[j])}
   ids.delete(0)
   if(locked.some(id=>ids.has(id))||gaps.some(j=>changed[j]))continue
   const g=grid(i,changed,poly),rows=[]
   g.seg.cells.forEach(({sourceId},k)=>{
    if(ids.has(sourceId)){
     const {xy,area}=g.rows[k]
     rows.push({xy,area,id:sourceId})
    }
   })
   proposals.push({index,ids:[...ids],rows})
  }catch(e){/* Invalid or ambiguous edits are never offered for approval. */}
 }
 return proposals
}
async function saveResult({frames,links,overrides,meta,conflicts=[],agentLinks={},reviewLog=[],protocol='',provisional=false,growthMode='all',outputs,sampleName=''}){
 const include=k=>!outputs||outputs.includes(k)
 const output=[],data={sampleName,early:[],late:[],meta,reviewLog,protocol,conflicts,provisional,growthMode}
 for(const [i,f] of frames.entries()){
  report((i?'24':'0')+' h  ·  回读确认后的网格',5+i*15)
  const im=ims[i],g=grid(i,f.labels,f.poly)
  Object.assign(im,{poly:f.poly,customOutline:f.customOutline,inferred:f.inferred,meshStats:g.seg.meshStats,segStats:f.segStats,alerts:f.alerts,pockets:f.pockets})
  im.localNoise=f.localNoise;im.radius=Math.sqrt(polyArea(f.poly)/Math.PI)*im.s
  im.eraseCount=f.eraseCount;im.edits=f.edits
  if(include('mesh'))output.push([(i?'24':'0')+'h.mgxm',g.mesh])
  data[i?'late':'early']=g.rows
  if(i)data.rim=exteriorLabels(im,g.seg.labels)
 }
 must(data.late.length===links.length,'分割已修改，请先更新追踪。')
 for(const r of data.late){
  const l=links[r.id-1],manual=Object.hasOwn(overrides,r.id),assisted=!manual&&Object.hasOwn(agentLinks,r.id),parent=manual?overrides[r.id]:assisted?agentLinks[r.id]:l.parent
  must(l.id===r.id&&(!parent||data.early[parent-1]?.id===parent),'关联编号失效，请重新追踪。')
  Object.assign(r,{parent,autoParent:l.parent,overlap:l.overlap,manual,assisted,reasons:manual||assisted?[]:l.reasons.slice()})
 }
 const groups=new Map()
 for(let r of data.late)if(r.parent){
  if(!groups.has(r.parent))groups.set(r.parent,[])
  groups.get(r.parent).push(r)
 }
 for(let [id,group] of groups)if(group.some(c=>c.manual||c.assisted)){
  let ratio=group.reduce((v,c)=>v+c.area,0)/data.early[id-1].area
  for(let r of group){
   r.reasons=r.reasons.filter(s=>!['多于两个后代','面积变化偏大','母细胞覆盖不足'].includes(s))
   if(group.length>2)r.reasons.push('多于两个后代')
   if(ratio<.8||ratio>2.5)r.reasons.push('面积变化偏大')
  }
 }
 if(ims.length===2)data.fileKey=inputHashes.join(':')
 summarize(data)
 report('测量 SAM 与细胞面积',40)
 if(ims[0]?.layer==='L2'){
  data.layer='L2'
  data.layerInfo=ims.map(im=>layerMeasurements(im,im.poly))
 }
 data.sam=ims.map((im,i)=>measureSam(im,im.poly,i?data.included.length:data.early.length))
 if(data.layer==='L2'&&include('qc'))for(const [i,im] of ims.entries()){
  const prefix=ims.length===1?'':i?'24h-':'0h-'
  output.push([prefix+'L2-confidence.png',await l2QualityImage(im)])
  for(const [name,bytes] of l2Maps(im))output.push([prefix+name,bytes])
 }
 if(include('excel'))output.push(['analysis.xlsx',await book(data,ims,outputs)])
 let modes=['qc','size','size-merge']
 if(ims.length===2)modes.push('proliferation','asy','asy-0.45','growth')
 let preview
 for(let [i,mode] of modes.entries()){
  if(i&&!include(mode))continue
  report('绘制 '+mode+'.jpg',45+i*5)
  const img=await figure(mode,data,ims)
  if(!i)preview=img
  if(include(mode))output.push([mode+'.jpg',img])
 }
 must(output.length,'请至少选择一种输出。')
 let index=0
 const archive=await zip(output,name=>report('打包 '+name,78+(index++)*2.6))
 return {archive,preview,study:studySnapshot(data,ims,inputHashes),early:data.early.length,late:data.late.length,included:data.included.length,linked:data.linked,rate:data.rate,means:data.means,div:data.div.length,flagged:data.flagged}
}
// A queue candidate is valid only for byte-identical files, calibration,
// projection and outlines. Discard on any change and on the first use.
let pendingCandidate=null
async function restoreCandidate(cache){
 const unpack=blob=>new Response(blob.stream().pipeThrough(new DecompressionStream('gzip')))
 const state=await unpack(cache.details).json()
 for(const [i,g] of state.cells.entries()){
  g.labels=new Int32Array(await unpack(cache.labels[i]).arrayBuffer())
  must(g.labels.length===ims[i].W*ims[i].H,'缓存尺寸不符')
 }
 return state
}
async function request(q){
 if(q.cmd.startsWith('layer'))return layerRequest(q)
 if(q.cmd==='prepare')layerCache=null
 if(layerCache&&['reproject','thresholdPreview','thresholdCommit','thresholdDiscard'].includes(q.cmd))
  must(ims===layerCache.L1,'L1 表面参数只可在 L1 模式修改。')
 if(layerCache&&['segment','save'].includes(q.cmd)){
  layerCache.stack=null
  layerCache.draft=null
  must((q.layer||'L1')===(ims[0].layer||'L1'),'当前层已切换，请重新操作。')
 }
 if(['prepare','reproject','thresholdCommit'].includes(q.cmd))pendingCandidate=null
 if(q.cmd==='prepare'){
  rawFiles=q.files;config=q.opt;ims=[];previewStacks=[];surfaceDraft=null;previewCache=null
  const frames=[],hashes=inputHashes=[]
  for(let i=0;i<q.files.length;i++)frames.push(await projection(i,{denoise:true},hashes))
  if(frames.length===2){
   report('对照两期投影，估算 0 h 显示角度',97)
   frames[0].alignment=viewAlignment(frames)
  }
  if(q.candidate?.key===hashes.join(':')&&Object.keys(q.opt).length===Object.keys(q.candidate.opt).length&&
     Object.keys(q.opt).every(k=>q.opt[k]===q.candidate.opt[k]))
   pendingCandidate=q.candidate
  return {frames}
 }
 if(q.cmd==='viewAlignment')return viewAlignment(ims.map((im,i)=>({...im,poly:q.polys[i]})))
 if(q.cmd==='thresholdPreview')return thresholdPreview(q)
 if(q.cmd==='thresholdCommit')return commitThreshold(q)
 if(q.cmd==='thresholdDiscard'){surfaceDraft=null;previewCache=null;return true}
 if(q.cmd==='reproject')return projection(q.i,{thresholdScale:q.thresholdScale??1,order:q.order||config.order,newDirection:q.newDirection,erase:q.erase,denoise:q.denoise,localNoise:q.localNoise,poly:q.poly})
 if(q.cmd==='segment'){
  const candidate=pendingCandidate
  pendingCandidate=null
  if(candidate&&q.frames.every(f=>!f.labels)&&JSON.stringify(q.frames.map(f=>f.poly))===JSON.stringify(candidate.polys)){
   try{
    const restored=await restoreCandidate(candidate)
    report('读取已计算的分割与亲子关系',100)
    return restored
   }catch{/* Fall through to the usual calculation. */}
  }
  return analyse(q)
 }
 if(q.cmd==='edit')return modify(q)
 if(q.cmd==='evidence')return ims[q.i].evidence
 if(q.cmd==='previews')return previewEdits(q)
 if(q.cmd==='save')return saveResult(q)
 throw Error('无法识别请求。')
}
self.onmessage=e=>cv.then(async()=>{
 try{self.postMessage({answer:await request(e.data)})}
 catch(error){self.postMessage({error:error.message||'计算失败。请检查文件或调整选区。'})}
})
