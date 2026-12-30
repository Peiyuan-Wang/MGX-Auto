// Hold one full raw volume for interactive previews. The L1 and L2 meshes,
// fluorescence and segmentations are never shared. Original files stay local.
async function layerStack(i){
 const cache=layerCache
 if(cache.stack?.i===i)return cache.stack.volume
 cache.stack=null
 const file=rawFiles[i],bytes=await file.arrayBuffer()
 const volume=calibrate(/\.czi$/i.test(file.name)?readCZI(bytes):await readTIFF(bytes),config)
 const {W,H,L}=cache.L1[i]
 must(W===volume.W&&H===volume.H&&L===volume.L,'原图堆栈已改变。请重新打开文件。')
 cache.stack={i,volume}
 return volume
}
function layerMeasurements(im,poly){
 const mask=scanPoly(im,poly)
 let total=0,valid=0,low=0
 for(let j=0;j<mask.length;j++)if(mask[j]){
  total++
  if(im.quality[j]){valid++;if(im.confidence[j]<128)low++}
 }
 const {depth,thickness,patches}=im.l2Settings
 return {depth,thickness,corrections:patches.length,coverage:valid/Math.max(total,1),lowConfidence:low/Math.max(total,1),medianDepth:im.info.medianDepth??null}
}
// Restrict both automatic and edited cells to well-supported 3D vertices.
// A displaced junction plus bilinear sampling can use pixels up to two
// lattice pixels away. Never interpolate against the missing-Z sentinel.
function supportedL2Cells(im,seg,automatic){
 const {W,quality}=im
 const unsupported=seg.cells.filter(c=>c.list.some(j=>{
  for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)if(!quality[j+dy*W+dx])return true
  return false
 }))
 if(!unsupported.length)return seg
 must(automatic,'轮廓触及无有效 L2 投影的位置，未应用。请避开紫色区域或调整投影。')
 const keep=seg.labels.slice()
 for(const c of unsupported)for(const j of c.list)keep[j]=0
 must(seg.cells.length-unsupported.length>=10,'有效 L2 区域内完整细胞不足 10 格。请检查原始剖面和投影带。')
 const next=packLabels(im,keep)
 for(const c of next.cells)c.flags=seg.cells[c.sourceId-1].flags
 return {...next,dropped:seg.dropped,segStats:{...seg.segStats,missingLayer:unsupported.length}}
}
function markL2Cells(im,g){
 for(const c of g.seg.cells){
  let weak=0
  for(const j of c.list){
   must(im.quality[j],'该处没有可用的 L2 投影，无法可靠测量。请返回选区核查界面。')
   if(im.confidence[j]<128)weak++
  }
  if(weak*5>=c.list.length)c.flags=[...new Set([...(c.flags||[]),'L2 界面待查'])]
 }
}
async function l2QualityImage(im){
 const {W,H,signal,quality,confidence}=im,canvas=new OffscreenCanvas(W,H),a=canvas.getContext('2d')
 const pixels=a.createImageData(W,H),mask=scanPoly(im,im.poly),b=pixels.data
 for(let j=0;j<mask.length;j++){
  const k=4*j,v=signal[j]
  b[k]=b[k+1]=b[k+2]=v;b[k+3]=255
  if(!mask[j])b[k+3]=70
  else if(!quality[j]){b[k]=85;b[k+1]=43;b[k+2]=97}
  else if(confidence[j]<128){b[k]=v*.6+102;b[k+1]=v*.6+57;b[k+2]=v*.6+8}
 }
 a.putImageData(pixels,0,0)
 return canvas.convertToBlob({type:'image/png'})
}
function checkedLayerSettings(settings,im){
 const {depth,thickness,patches}=settings
 must(depth>=.5&&depth<=5&&thickness>=.3&&thickness<=3&&depth>=thickness/2,'投影带应完全位于界面内侧，请调整中心深度或厚度。')
 must(Array.isArray(patches)&&patches.length<=120&&patches.every(({x,y,radius,delta})=>
  Number.isFinite(x)&&x>=0&&x<im.W&&Number.isFinite(y)&&y>=0&&y<im.H&&
  Number.isFinite(radius)&&radius>=2&&radius<=20&&Number.isFinite(delta)&&Math.abs(delta)<=4),
  '校正点无效或修正超过 120 处。')
 return {depth,thickness,patches}
}
function l2Image(parent,model,volume,settings){
 const l2Settings=checkedLayerSettings(settings,parent)
 const result=projectL2(volume,parent,model,l2Settings)
 const {W,H,L,s,dz,reverse,orientation,name,cal,th}=parent
 return {W,H,L,s,dz,reverse,orientation,name,cal,th,...result,layer:'L2',offset:0,l2Settings,
  removed:null,denoise:false,evidence:{enabled:false},localNoise:null}
}
function layerPayload(im,poly){
 const {ht,signal,confidence,info,l2Settings}=im
 return {ht,signal,confidence,l2Settings,info:{...info,...layerMeasurements(im,poly)}}
}
async function layerRequest(q){
 const {i,cmd}=q
 const cache=layerCache??={L1:ims,L2:null,models:[],serial:0}
 if(cmd==='layerBuild'){
  must(ims===cache.L1&&q.frames.length===ims.length,'请先切换到 L1 并确认选区。')
  const models=[],next=[],frames=[]
  for(const [k,f] of q.frames.entries()){
   const parent=cache.L1[k],update=(note,v=0)=>report((k?'24 h':'0 h')+' · '+note,(k+v)/ims.length*99)
   must(validPoly(f.poly),'请先检查 L1 选区。')
   update('读取原始荧光堆栈')
   const volume=await layerStack(k)
   let labels=f.labels
   if(!labels){
    update('提取 L1 细胞邻接证据',.07)
    try{labels=segment(parent,{...config,poly:f.poly}).labels}catch{labels=null}
   }
   const model=estimateL2(volume,parent,f.poly,(t,n)=>update(t,.12+.71*n),labels)
   models.push(model)
   update('沿 L2 法线投影原始荧光',.88)
   const im=l2Image(parent,model,volume,q.settings)
   next.push(im);frames.push(layerPayload(im,f.poly))
  }
  // Commit both times together. An interrupted build never mixes layers.
  cache.models=models;cache.L2=next;cache.draft=null;ims=next
  pendingCandidate=null
  return {frames}
 }
 if(cmd==='layerSwitch'){
  must(q.layer==='L1'||q.layer==='L2'&&cache.L2,'尚无 L2 界面。')
  ims=cache[q.layer];cache.draft=null;cache.stack=null
  return true
 }
 must(cache.L1[i]&&cache.L2?.[i],'请先提取 L2 界面。')
 if(cmd==='layerSection'){
  const {W,H,L,planes}=await layerStack(i)
  const width=q.points.length,gray=new Uint8ClampedArray(width*L),indices=q.points.map(([x,y])=>{
   x=Math.round(x);y=Math.round(y)
   return x<0||y<0||x>=W||y>=H?-1:y*W+x
  })
  const reverse=cache.L1[i].reverse
  const raw=new Uint16Array(gray.length),counts=new Uint32Array(65536)
  let n=0
  for(let z=0;z<L;z++){
   const plane=planes[reverse?L-1-z:z]
   for(let x=0;x<width;x++)if(indices[x]>=0){
    const v=plane[indices[x]]
    raw[z*width+x]=v
    if(v){counts[v]++;n++}
   }
  }
  let p=65535,t=n*.005
  for(;p>1;p--)if((t-=counts[p])<0)break
  for(let j=0;j<raw.length;j++)gray[j]=255*raw[j]/p
  return {width,widthPx:width,height:L,gray:new Uint8Array(gray.buffer)}
 }
 must(ims===cache.L2,'L2 预览已失效，请重新选择该层。')
 if(cmd==='layerPreview'||cmd==='layerCorrect'){
  cache.draft=null
  const im=l2Image(cache.L1[i],cache.models[i],await layerStack(i),q.settings)
  const token=++cache.serial
  if(cmd==='layerCorrect'){
   const p=im.l2Settings.patches.at(-1),j=Math.round(p.y)*im.W+Math.round(p.x)
   must(im.quality[j]&&ims[i].quality[j]&&Math.abs(ims[i].ht[j]-im.ht[j])>1e-5,'修正位置超出有效层间范围或当前投影带，原曲面已保留。请减小位移或先调整投影。')
   ims[i]=im
  }
  else cache.draft={i,im,token}
  return {...layerPayload(im,q.poly),token}
 }
 if(cmd==='layerApply'){
  must(cache.draft?.i===i&&cache.draft.token===q.token,'预览已过期，请重新调整参数。')
  ims[i]=cache.draft.im;cache.draft=null
  return true
 }
 if(cmd==='layerDiscard'){cache.draft=null;return true}
 throw Error('未知的层分析操作。')
}
