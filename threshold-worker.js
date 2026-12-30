// Cache only a small XY-binned volume for slider input. Never drop Z planes
// or use these pixels when committing, editing, measuring or exporting.
function makePreviewStack(stack){
 const {W,H,L,sx,sy,dz}=stack
 const ratio=Math.max(1,Math.max(W,H)/360,Math.sqrt(W*H*L/13500000))
 const w=Math.max(1,Math.round(W/ratio)),h=Math.max(1,Math.round(H/ratio))
 if(Math.min(w,h)<80)return null
 const planes=stack.planes.map(plane=>{
  if(w===W&&h===H)return plane.slice()
  const eight=plane.BYTES_PER_ELEMENT===1
  const src=cv.matFromArray(H,W,eight?cv.CV_8U:cv.CV_16U,plane)
  const small=new cv.Mat()
  try{
   cv.resize(src,small,new cv.Size(w,h),0,0,cv.INTER_AREA)
   return (eight?small.data:small.data16U).slice()
  }finally{src.delete();small.delete()}
 })
 return {W:w,H:h,L,sx:sx*W/w,sy:sy*H/h,dz,planes}
}
let previewStacks=[],surfaceDraft=null,previewCache=null
function projectionPayload(im,poly,order,baseline){
 const {W,H,s,signal,removed,reverse,orientation,ht,dz,L,domeInfo,surfaceInfo}=im
 return {W,H,s,signal,removed,poly,reverse,orientation,order,ht,dz,L,domeInfo,surfaceInfo,
  thresholdScale:surfaceInfo?.scale??1,
  originalSignal:baseline?(im.evidence.enabled&&im.evidence.alternative||signal):null}
}
async function thresholdPreview(q){
 const {i,scale}=q,im=ims[i],stack=previewStacks[i]
 must(im&&Number.isFinite(scale)&&scale>=.5&&scale<=1.8,'阈值倍数须在 0.50 至 1.80 之间。')
 surfaceDraft=null
 const opts={order:im.orientation.requested,thresholdScale:scale,denoise:im.denoise,
  erase:q.erase,localNoise:null,poly:q.poly}
 if(q.full||!stack){
  const payload=await projection(i,{...opts,draft:true})
  return {full:true,...payload}
 }
 const {W,H}=stack
 const dx=W/im.W,dy=H/im.H
 if(q.erase){
  const mask=opts.erase=new Uint8Array(W*H)
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
   const k=Math.floor((x+.5)/dx)+im.W*Math.floor((y+.5)/dy)
   mask[x+W*y]=q.erase[k]
  }
 }
 opts.poly=q.poly.map(([x,y])=>[(x+.5)*dx-.5,(y+.5)*dy-.5])
 if(previewCache?.stack!==stack)previewCache={stack}
 const configSmall={...config,...opts,previewCache,order:im.reverse?'bottom':'top',preview:true}
 const projected=projectVol(stack,configSmall)
 const poly=propose(projected,configSmall)
 const {signal,ht,s,L,dz,surfaceInfo,domeInfo}=projected
 return {full:false,W,H,s,signal,ht,L,dz,surfaceInfo,domeInfo,poly,thresholdScale:scale}
}
function commitThreshold(q){
 const draft=surfaceDraft
 must(draft&&draft.i===q.i&&draft.original===ims[q.i]&&draft.scale===q.scale,'阈值预览已失效，请重新预览。')
 ims[q.i]=draft.im;surfaceDraft=null;previewCache=null
 return true
}
