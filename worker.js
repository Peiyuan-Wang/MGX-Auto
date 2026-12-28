let ims=[],config={},rawFiles=[]
const report=(text,progress)=>self.postMessage({text,progress:Math.round(progress)})
async function projection(i,settings,hashes){
 const f=rawFiles[i],opts={...config,...settings}
 const update=(msg,x=0)=>report((i?'24':'0')+' h  ·  '+msg,hashes?(i+x)*96/rawFiles.length:x*98)
 update('读取原图')
 must(f.size<1100000000,'单个文件需要小于 1.1 GB。')
 let buf=await f.arrayBuffer()
 if(hashes){
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',buf)).join(',')
  must(!hashes.includes(hash),'两份文件内容完全一样，请检查时间点。');hashes.push(hash)
 }
 const stack=calibrate(/\.czi$/i.test(f.name)?readCZI(buf):await readTIFF(buf),opts)
 buf=null
 let im=projectVol(stack,opts,(m,x)=>update(m,.05+x*.82))
 update('沿法线投影 2–4 µm',.9)
 Object.assign(im,{name:f.name,denoise:opts.denoise,cal:'XY '+(opts.xy?'手动填写':'文件')+'  /  Z '+(opts.z?'手动填写':'文件')})
 let poly=propose(im,opts)
 const {W,H,s,signal,removed,reverse}=im
 ims[i]=im
 return {W,H,s,signal,removed,poly,reverse,ht:im.ht,dz:im.dz,L:im.L,domeInfo:im.domeInfo,
  originalSignal:hashes?(im.evidence.enabled&&im.evidence.alternative||im.signal):null}
}
function grid(i,labels,poly){
 const im=ims[i],seg=labels?packLabels(im,labels):segment(im,{...config,poly})
 must(seg.cells.length>=10,'至少要保留 10 个细胞。请扩大选区或撤销部分修改。')
 const mesh=makeMesh(im,seg),rows=parseMesh(mesh,im)
 if(poly){
  seg.pockets=checkVoids(im,seg,poly)
  // Initial inclusion uses the projected label centre rounded to an image
  // pixel. The area-weighted 3D centroid can cross that line on steep slopes.
  for(const r of rows){
   const x=(im.W-1)/2+r.center[0]/im.s,y=(im.H-1)/2-r.center[1]/im.s
   let inside=false
   for(let j=0,k=poly.length-1;j<poly.length;k=j++){
    const [a,b]=poly[j],[c,d]=poly[k]
    if((b>y)!==(d>y)&&x<a+(c-a)*(y-b)/(d-b))inside=!inside
   }
   if(!inside)(seg.cells[r.id-1].flags??=[]).push('三维质心投影在圈外')
  }
 }
 return {seg,mesh,rows,W:im.W}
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
  try{result=track(...cells.map(c=>c.rows),(m,x)=>report(m,36+x*.62))}
  catch(e){
   result.meta={poor:true,score:null};result.late=cells[1].rows
   for(let r of result.late){r.parent=null;r.overlap=null;r.reasons=['配准失败，未分配母细胞']}
  }
 }
 const links=result.late.map(({id,parent,best,overlap,second,secondOverlap,bestCover,cover,growth,reasons})=>({id,parent,best,overlap,second,secondOverlap,bestCover,cover,growth,reasons}))
 // Aligned paths share the early frame's normalized, tilt-corrected coordinates.
 if(cells.length===2&&result.meta.score!=null){
  for(let c of cells)for(let r of c.rows)c.cells[r.id-1].aligned=r.path
 }
 for(let c of cells)delete c.rows
 return {cells,links,meta:result.meta}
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
   const g=grid(i,changed),rows=[]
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
async function saveResult({frames,links,overrides,meta,agentLinks={},reviewLog=[],protocol=''}){
 const output=[],data={early:[],late:[],meta,reviewLog,protocol}
 for(const [i,f] of frames.entries()){
  report((i?'24':'0')+' h  ·  回读确认后的网格',5+i*15)
  const im=ims[i],g=grid(i,f.labels)
  Object.assign(im,{poly:f.poly,meshStats:g.seg.meshStats,segStats:f.segStats,alerts:f.alerts,pockets:f.pockets})
  im.localNoise=f.localNoise;im.radius=Math.sqrt(polyArea(f.poly)/Math.PI)*im.s
  im.eraseCount=f.eraseCount;im.edits=f.edits
  output.push([(i?'24':'0')+'h.mgxm',g.mesh])
  data[i?'late':'early']=g.rows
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
 summarize(data)
 report('汇总面积和亲子关系',40)
 output.push(['analysis.xlsx',await book(data,ims)])
 let modes=['qc','size','size-merge']
 if(ims.length===2)modes.push('proliferation','asy','asy-0.45')
 let preview
 for(let [i,mode] of modes.entries()){
  report('绘制 '+mode+'.jpg',45+i*5)
  const img=await figure(mode,data,ims)
  if(!i)preview=img
  output.push([mode+'.jpg',img])
 }
 let index=0
 const archive=await zip(output,name=>report('打包 '+name,78+(index++)*2.6))
 return {archive,preview,early:data.early.length,late:data.late.length,linked:data.linked,div:data.div.length,flagged:data.flagged}
}
async function request(q){
 if(q.cmd==='prepare'){
  rawFiles=q.files;config=q.opt;ims=[]
  const frames=[],hashes=[]
  for(let i=0;i<q.files.length;i++)frames.push(await projection(i,{denoise:true},hashes))
  return {frames}
 }
 if(q.cmd==='reproject')return projection(q.i,{erase:q.erase,denoise:q.denoise,localNoise:q.localNoise,poly:q.poly})
 if(q.cmd==='segment')return analyse(q)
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
