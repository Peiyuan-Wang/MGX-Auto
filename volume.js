const clamp=(v,a,b)=>Math.max(a,Math.min(b,v))
function calibrate(s,o){
 let {W,H,L,planes}=s
 must(W>=128&&H>=128&&W*H<=5000000&&L>=6&&L<=512&&W*H*L<=350000000&&planes.every(p=>p.length===W*H),'需要单通道、至少六层且尺寸一致的三维图像。')
 let sx=o.xy||s.sx,sy=o.xy||s.sy,dz=o.z||s.dz
 must(sx>=.075&&sx<=.6&&dz>=.1&&dz<=2&&Math.abs(sx/sy-1)<.02,'未找到可用的空间标定。请在设置内填写 XY 像素尺寸及 Z 层距（µm）。')
 return {...s,sx:+sx.toFixed(9),sy:+sy.toFixed(9),dz:+dz.toFixed(9)}
}
function readCZI(buf){
 const d=new DataView(buf),u=i=>d.getUint32(i,true),sz=i=>Number(d.getBigUint64(i,true)),txt=(i,n)=>new TextDecoder().decode(new Uint8Array(buf,i,n)).split('\0')[0]
 must(txt(0,10)==='ZISRAWFILE','文件不是标准 CZI。')
 let parts=new Map(),xml='',W,H,layout
 for(let off=0;off+32<=buf.byteLength;){
  let tag=txt(off,16),len=sz(off+16)
  must(len>0&&off+32+len<=buf.byteLength,'CZI 文件不完整。')
  if(tag==='ZISRAWMETADATA')xml=txt(off+288,u(off+32))
  if(tag==='ZISRAWSUBBLOCK'){
   const dim={},n=u(off+76)
   must(txt(off+48,2)==='DV'&&[0,1].includes(u(off+50))&&u(off+66)===0&&n<=10,'暂只支持单通道、未压缩的 8/16 位灰度 CZI。')
   for(let j=0;j<n;j++){let p=off+80+20*j;dim[txt(p,4)]=[u(p+4),u(p+8),u(p+16)]}
   must(dim.X&&dim.Y&&(!dim.Z||dim.Z[1]===1),'CZI 缺少有效的 XY 或 Z 尺寸。')
   const signature=Object.keys(dim).filter(k=>k!=='Z').sort().map(k=>[k,...dim[k]]).concat([u(off+50)])
   const layoutKey=JSON.stringify(signature)
   must(!layout||layout===layoutKey,'CZI 的通道、时间点、视野或像素类型随 Z 层变化，请先拆分再导入。')
   layout=layoutKey
   const w=dim.X[1],h=dim.Y[1],z=dim.Z?.[0]||0,bytes=1+u(off+50)
   must(!parts.has(z)&&(!W||(W===w&&H===h))&&w*h*bytes===sz(off+40)&&dim.X[2]===w&&dim.Y[2]===h,'CZI 含拼块、多个通道或时间点，请先按通道及时间点导出灰度 TIFF 堆栈。')
   W=w;H=h
   let p=off+288+u(off+32)
   must(p+w*h*bytes<=off+32+len,'CZI 层数据超出对应区块，请检查文件是否完整。')
   parts.set(z,new Uint8Array(buf,p,w*h*bytes))
  }
  off+=32+len
 }
 function step(axis){return Number(xml.match(new RegExp('<Distance Id="'+axis+'">\\s*<Value>([^<]+)'))?.[1])*1e6}
 const ix=[...parts.keys()].sort((a,b)=>a-b)
 must(ix.length&&ix.at(-1)-ix[0]+1===ix.length,'Z 序列不连续。')
 const planes=ix.map(i=>{const a=parts.get(i);return a.length===W*H?a:new Uint16Array(a.byteOffset%2?a.slice().buffer:a.buffer,a.byteOffset%2?0:a.byteOffset,W*H)})
 return {W,H,L:planes.length,planes,sx:step('X'),sy:step('Y'),dz:step('Z')}
}
// Validate declared depth and obey explicit OME plane-to-page mappings.
// A stack with channels, scenes or time points mixed into Z must not be
// turned into an apparently valid projection.
function orderedTIFFPages(planes,desc){
 const integer=(a,k)=>{
  const m=a.match(new RegExp('(?:^|\\s)'+k+'\\s*=\\s*["\']?(\\d+)','i'))
  return m?Number(m[1]):null
 }
 const L=planes.length
 const bad='TIFF 的 Z 层编号缺失、重复或与页数不符。请按单个通道和时间点重新导出。'
 must(['frames','channels','SizeC','SizeT'].every(k=>(integer(desc,k)??1)===1),'请拆分通道和时间点再处理。')
 must(['slices','images','SizeZ'].every(k=>(integer(desc,k)??L)===L),bad)
 const pixels=desc.match(/<(?:[\w.-]+:)?Pixels\b[^>]*>/g)||[]
 must(pixels.length<2,'此 TIFF 含多个图像序列，请先分别导出单个 Z 堆栈。')
 const mappings=desc.match(/<(?:[\w.-]+:)?TiffData\b[^>]*>/g)||[]
 if(!mappings.length)return planes
 const ordered=Array(L),used=new Set()
 for(const m of mappings){
  const ifd=integer(m,'IFD'),first=integer(m,'FirstZ')??0,count=integer(m,'PlaneCount')??(ifd===null?L:1)
  must(!integer(m,'FirstC')&&!integer(m,'FirstT')&&count>0&&first+count<=L&&(ifd??0)+count<=L,bad)
  for(let i=0;i<count;i++){
   const page=(ifd??0)+i
   must(!used.has(page)&&!ordered[first+i],bad)
   used.add(page);ordered[first+i]=planes[page]
  }
 }
 must(used.size===L,bad)
 return ordered
}
async function readTIFF(buf){
 const d=new DataView(buf),le=d.getUint16(0)===0x4949,U=i=>d.getUint16(i,le),D=i=>d.getUint32(i,le)
 must((le||d.getUint16(0)===0x4d4d)&&U(2)===42,'请使用普通多页 TIFF 堆栈，暂不支持 BigTIFF。')
 const seen=new Set()
 let off=D(4),planes=[],W,H,sx,sy,dz,desc='',depth
 while(off){
  must(!seen.has(off)&&off+2<=buf.byteLength,'TIFF 页索引错误或重复。');seen.add(off)
  let tags={},n=U(off);must(n<4096&&planes.length<512,'TIFF 页数或标签异常。')
  for(let j=0;j<n;j++){
   let p=off+2+j*12,typ=U(p+2),num=D(p+4),id=U(p),size=[0,1,1,2,4,8][typ]
   if(!size||num>2000000)continue
   let start=size*num<=4?p+8:D(p+8)
   if(typ===2){if(id===270&&!desc)desc=new TextDecoder().decode(new Uint8Array(buf,start,num));continue}
   tags[id]=Array.from({length:num},(_,k)=>{let a=start+size*k;return typ===3?U(a):typ===4?D(a):typ===5?D(a)/D(a+4):d.getUint8(a)})
  }
  let v=(t,def=1)=>tags[t]?.[0]??def,w=v(256),h=v(257),bits=v(258),codec=v(259)
  must(w*h<=5000000&&(!W||W===w&&H===h)&&v(277)===1&&v(339)===1&&[8,16].includes(bits)&&[1,8,32946].includes(codec)&&tags[273]&&v(262)===1&&v(317)===1,'请另存为未压缩 8 或 16 位单通道灰度 TIFF 堆栈。')
  must((!depth||bits===depth)&&v(274)===1,'TIFF 各层位深不一致或含旋转标志，请规范方向再导出。')
  must(tags[279]?.length===tags[273].length&&tags[273].length>0&&w*h*(planes.length+1)<=350000000,'TIFF 分条数据不完整或堆栈过大。')
  W=w;H=h;depth=bits
  const bytes=w*h*(bits/8),pix=new Uint8Array(bytes)
  let pos=0
  for(let j=0;j<tags[273].length;j++){
   must(tags[273][j]+tags[279][j]<=buf.byteLength,'TIFF 层数据不完整。')
   let raw=new Uint8Array(buf,tags[273][j],tags[279][j])
   if(codec!==1)raw=new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer())
   must(pos+raw.length<=bytes,'TIFF 解压后的像素数量超出图像尺寸。')
   pix.set(raw,pos);pos+=raw.length
  }
  must(pos===bytes,'TIFF 层数据不完整。')
  if(bits===16&&!le)for(let i=0;i<bytes;i+=2){let a=pix[i];pix[i]=pix[i+1];pix[i+1]=a}
  planes.push(bits===16?new Uint16Array(pix.buffer):pix)
  if(planes.length===1){
   const factor=v(296,0)===3?10000:v(296,0)===2?25400:/unit=(?:micron|um|µm|μm)/i.test(desc)?1:NaN
   const phys=ax=>{let value=Number(desc.match(new RegExp('PhysicalSize'+ax+'="([^"]+)'))?.[1]),unit=desc.match(new RegExp('PhysicalSize'+ax+'Unit="([^"]+)'))?.[1]||'µm';return value*({'µm':1,'μm':1,um:1,nm:.001,mm:1000,m:1e6}[unit]||NaN)}
   sx=phys('X')||factor/v(282);sy=phys('Y')||factor/v(283);dz=phys('Z')||Number(desc.match(/spacing=([.0-9e+-]+)/)?.[1])*(/unit=(?:micron|um|µm|μm)/i.test(desc)?1:NaN)
  }
  off=D(off+2+12*n)
 }
 planes=orderedTIFFPages(planes,desc)
 return {W,H,L:planes.length,planes,sx,sy,dz}
}
function blur(data,w,h,sigma,median=false){
 const x=cv.matFromArray(h,w,cv.CV_32F,data)
 if(median)cv.medianBlur(x,x,5)
 cv.GaussianBlur(x,x,new cv.Size(0,0),sigma)
 const a=x.data32F.slice();x.delete();return a
}
function quant(a,q){let b=Array.from(a);b.sort((u,v)=>u-v);return b[Math.floor((b.length-1)*q)]}
// Estimate the dark distribution and the foreground independently on a
// calibrated XY grid. Work only on copies blurred for surface detection.
// Robust per-column peaks do not give a few saturated voxels elsewhere in
// the stack the power to raise the threshold over the entire specimen.
function localSurfaceReference(layer,W,H,s){
 const L=layer.length,nx=Math.max(1,Math.round(W*s/8)),ny=Math.max(1,Math.round(H*s/8))
 const support=new Float32Array(nx*ny),rows=new Float32Array(nx*ny),dark=new Float32Array(nx*ny),weak=new Float32Array(nx*ny)
 const stride=Math.max(1,Math.round(.85/s))
 let maxPeak=0
 for(let v=0;v<ny;v++)for(let u=0;u<nx;u++){
  const pix=[]
  const x0=Math.round(u*W/nx),y0=Math.round(v*H/ny)
  for(let y=y0;y<Math.round((v+1)*H/ny);y+=stride)
  for(let x=x0;x<Math.round((u+1)*W/nx);x+=stride)pix.push(x+y*W)
  const highs=new Float32Array(pix.length),sample=new Float32Array(pix.length)
  const slices=[]
  let sum=0,sum2=0,jitter=0
  // Select the quietest planes without assuming which side faces the lens.
  // The lower half of the spatial distribution is less sensitive to walls.
  for(let z=0;z<L;z++){
   const p=layer[z],prev=layer[z-1]
   for(let k=0;k<pix.length;k++){
    const j=pix[k],a=p[j]
    sample[k]=a
    sum+=a;sum2+=a*a
    if(prev){
     highs[k]=Math.max(highs[k],(a+prev[j])*.5)
     jitter+=(a-prev[j])**2
    }
   }
   sample.sort()
   const q=sample[pix.length>>1]
   slices.push([q,q-sample[Math.floor(.16*pix.length)],sample[Math.floor(.84*pix.length)],sample[Math.floor(.90*pix.length)]])
  }
  slices.sort((a,b)=>a[0]-b[0]||a[1]-b[1]||a[2]-b[2]||a[3]-b[3])
  const quiet=slices.slice(0,Math.max(1,Math.min(4,L>>4)))
  const bg=quant(quiet.map(r=>r[0]),.5),sigma=quant(quiet.map(r=>r[1]),.5)
  const peak=quant(highs,.63),span=Math.max(0,peak-bg)
  maxPeak=Math.max(maxPeak,span)
  const k=u+v*nx
  // A low local cutoff alone would turn noisy regions entirely outside
  // the specimen into an apparent surface. In a dark field, adjacent
  // Z differences account for about twice the single-voxel variance.
  // A resolved tissue interface persists across Z, or shows a strong
  // coherent rise in plane intensities even for sparsely sampled stacks.
  const spread=Math.max(.5,(sigma+quant(quiet.map(r=>r[2]),.5)-bg)*.5)
  const wallRise=Math.max(...slices.map(r=>r[3]))-quant(quiet.map(r=>r[3]),.5)
  const variance=sum2-sum*sum/(pix.length*L)
  const coherence=1-jitter*L/(2*(L-1)*Math.max(1,variance))
  support[k]=+(variance>0&&coherence>.28||slices[L-1][0]-bg>5*spread||wallRise>9*spread)
  dark[k]=bg
  rows[k]=bg+Math.max(.235*span,4.2*sigma,.5)
  weak[k]=bg+Math.max(.11*span,2.1*sigma,.5)
 }
 must(maxPeak>0,'无法检测膜信号。请检查通道与层序。')
 // Bilinear interpolation avoids abrupt changes at tile boundaries.
 const interpolate=grid=>{
  const out=new Float32Array(W*H)
  for(let y=0;y<H;y++){
   const v=clamp((y+.5)*ny/H-.5,0,ny-1),a=(v|0)*nx,b=Math.min(a+nx,(ny-1)*nx),f=v-(v|0)
   for(let x=0;x<W;x++){
    const u=clamp((x+.5)*nx/W-.5,0,nx-1),c=u|0,d=Math.min(c+1,nx-1),g=u-c
    out[y*W+x]=((1-g)*grid[a+c]+g*grid[a+d])*(1-f)+((1-g)*grid[b+c]+g*grid[b+d])*f
   }
  }
  return out
 }
 return {reference:interpolate(rows),floor:interpolate(weak),support:interpolate(support),bg:interpolate(dark)}
}
function localSurfaceThresholds(base,scale=1){
 must(Number.isFinite(scale)&&scale>=.5&&scale<=1.8,'表面阈值倍率应在 0.5 至 1.8 之间。')
 const {reference,bg}=base
 const level=scale===1?reference:new Float32Array(reference.length)
 if(scale!==1){
  for(let j=0;j<level.length;j++)level[j]=bg[j]+scale*(reference[j]-bg[j])
 }
 const values=[]
 for(let i=0;i<level.length;i+=103)values.push(level[i])
 const p=q=>+quant(values,q).toFixed(2)
 const info={method:'local-snr',scale,p10:p(.1),p50:p(.5),p90:p(.9),restored:0,rejected:0,coverage:0,warning:''}
 return {...base,level,info}
}
// A sustained Z crossing survives. A very bright single-plane feature is
// left for the reversible protrusion filter rather than silently removed.
function surfaceDepth(layer,W,H,s,dz,{level,floor,info,support}){
 const N=W*H,L=layer.length,top=new Float32Array(N).fill(L)
 const early=new Uint8Array(N)
 for(let i=0;i<L;i++){
  const a=layer[i],b=layer[i+1],c=layer[i-1]
  for(let j=0;j<N;j++)if(top[j]===L&&a[j]>level[j]&&support[j]>.40){
   if(a[j]>level[j]*1.55||b&&b[j]>.76*level[j]||c&&c[j]>.76*level[j])top[j]=i
   else early[j]=1
  }
 }
 const t=cv.matFromArray(H,W,cv.CV_32F,top)
 cv.medianBlur(t,t,5)
 const ref=t.data32F.slice()
 t.delete()
 for(let j=0;j<N;j++)if(early[j]||top[j]+1.25/dz<ref[j])info.rejected++
 top.set(ref)
 // Opposite points on a tilted plane predict its height at the middle.
 // Require three agreeing directions, a short physical gap and actual
 // fluorescence at the predicted depth. Never paint a signal-free void.
 for(const r of [2.2,4.1]){
  const R=Math.max(2,Math.round(r/s)),D=Math.max(1,Math.round(R/Math.SQRT2)),dirs=[R,R*W,D*(W+1),D*(W-1)]
  for(let y=R;y<H-R;y++)for(let x=R;x<W-R;x++){
   const j=y*W+x,z=top[j]
   let total=0,n=0,low=Infinity,high=0
   for(let k=0;k<4;k++){
    const a=ref[j+dirs[k]],b=ref[j-dirs[k]]
    if(a>=L-1||b>=L-1||Math.abs(a-b)*dz>r*3.6)continue
    const m=(a+b)/2
    if((z-m)*dz<1.6)continue
    n++;total+=m;low=Math.min(low,m);high=Math.max(high,m)
   }
   if(n<3||(high-low)*dz>Math.max(1.2,2*dz))continue
   const predicted=total/n
   const first=Math.max(0,Math.floor(predicted-.8/dz)),last=Math.min(L-2,Math.ceil(predicted+.8/dz))
   const gate=Math.min(level[j],floor[j])
   for(let k=first;k<=last;k++){
    if(layer[k][j]>gate&&layer[k+1][j]>gate*.8){
     if(k<z){top[j]=k;info.restored++}
     break
    }
   }
  }
 }
 let total=0,valid=0
 for(let y=H*.3|0;y<H*.7;y+=2)for(let x=W*.3|0;x<W*.7;x+=2){
  total++
  if(top[y*W+x]<L-1)valid++
 }
 info.coverage=valid/(total||1)
 if(info.coverage<.9)info.warning='中央区域部分位置未找到连续表面，请核对投影和阈值。'
 return top
}
// Compare both exposed faces in a calibrated central crop. Empty padding
// changes "first visible slice" but not curvature or local wall contrast.
// Scores are diagnostic rankings, not probability estimates.
function surfaceOrientation(planes,layer,W,H,L,s,dz,th,order='auto',reference=null){
 must(['auto','top','bottom'].includes(order),'无法识别 Z 层序。请选自动、首层或末层。')
 const cx=W>>1,cy=H>>1
 const stride=Math.max(1,Math.round(.38/s)),step=s*stride
 const R=Math.min(32,.33*Math.min(W,H)*s),half=Math.max(6,Math.ceil(R/step*1.25))
 const width=2*half+1,M=width*width
 const windowDepth=(reverse)=>{
  const arr=new Float32Array(M).fill(L),edges=[]
  for(let y=0;y<width;y++)for(let x=0;x<width;x++){
   const v=cy+(y-half)*stride,u=cx+(x-half)*stride
   if(u<0||u>=W||v<0||v>=H)continue
   const k=v*W+u,p=y*width+x
   for(let i=0;i<L;i++){
    if(layer[reverse?L-1-i:i][k]>(reference?reference[k]:th)){arr[p]=i;break}
   }
  }
  // Preserve the old centre statistic as a tie-breaker only, never
  // as the sole test for inversion of the stack.
  for(let y=H*.39|0;y<H*.61;y+=6)for(let x=W*.39|0;x<W*.61;x+=6){
   let i=0
   while(i<L&&layer[reverse?L-1-i:i][y*W+x]<(reference?reference[y*W+x]:th))i++
   edges.push(i)
  }
  const z=blur(arr,width,width,1.4/step,true)
  const grey=new Float32Array(M)
  const h=Math.max(1,Math.round(1.8/step)),inner=[],outer=[],texture=[]
  let rough=0,total=0,valid=0
  for(let y=h;y<width-h;y++)for(let x=h;x<width-h;x++){
   const p=y*width+x,r=Math.hypot(x-half,y-half)*step
   if(r>R)continue
   total++
   if(z[p]>L-1||arr[p]>=L)continue
   const dx=(z[p+1]-z[p-1])*dz/(2*step),dy=(z[p+width]-z[p-width])*dz/(2*step)
   const norm=Math.sqrt(dx*dx+dy*dy+1)
   let value=0,count=0
   for(let t=2;t<=4;t+=.5){
    const u=cx+(x-half)*stride-Math.round(t*dx/(s*norm))
    const v=cy+(y-half)*stride-Math.round(t*dy/(s*norm))
    const w=Math.round(z[p]+(t/norm-.9)/dz)
    if(w>=0&&w<L&&u>=0&&u<W&&v>=0&&v<H){
     value+=planes[reverse?L-1-w:w][v*W+u];count++
    }
   }
   if(count<3)continue
   valid++
   grey[p]=value/count
   if(r<.25*R)inner.push(z[p]*dz)
   if(r>.72*R)outer.push(z[p]*dz)
   if(r<.84*R){
    const rx=z[p+h]+z[p-h]-2*z[p],ry=z[p+h*width]+z[p-h*width]-2*z[p]
    rough+=Math.min(2,Math.hypot(rx,ry)*dz/(step*h)**2)
    texture.push(p)
   }
  }
  const fine=blur(grey,width,width,.53/step),broad=blur(grey,width,width,1.4/step)
  let small=0,large=0,light=0
  for(const p of texture){
   small+=Math.abs(grey[p]-fine[p]);large+=Math.abs(fine[p]-broad[p]);light+=grey[p]
  }
  const relief=inner.length&&outer.length?quant(outer,.5)-quant(inner,.5):0
  const coverage=valid/(total||1)
  const cup=clamp(.5+relief/Math.max(3,.18*R),0,1)
  const smooth=1/(1+((rough/(texture.length||1))/.16)**2)
  const structure=clamp((large/(small+1e-8)-.32)/.85,0,1)*clamp(large/(.12*light+th*.005*texture.length+1e-8),0,1)
  return {edge:quant(edges,.5),score:Math.round(coverage*(34*cup+38*smooth+28*structure)),coverage}
 }
 const a=windowDepth(false),b=windowDepth(true)
 const first=a.edge,last=b.edge,delta=a.score-b.score
 const recommended=(Math.abs(delta)<6?first<=last:delta>0)?'top':'bottom'
 const selected=order==='auto'?recommended:order
 let warning=''
 if((selected==='top'?a:b).coverage<.5)warning='中央有效表面较少，请核对层序、通道和标定。'
 else if(Math.abs(delta)<10||Math.max(a.score,b.score)<45)warning='两个方向的表面证据不足以可靠判断，请对照首层和末层。'
 else if(selected!==recommended)warning='另一侧更像表面，建议切换方向对比。'
 else if(order==='auto'&&first!==last&&(first<last)!==(selected==='top'))warning='空层判断与表面形态不一致，已优先采用形态证据。请核对投影。'
 return {requested:order,selected,recommended,first,last,topScore:a.score,bottomScore:b.score,warning}
}
// Surface location from a thresholded, smoothed stack. Projection reads the original stack.
function projectVol({planes,W,H,L,sx:s,dz},opt={},report=()=>{}){
 // The optional cache belongs to one immutable preview stack. Keep both
 // the stack and its smoothed copy in file order even after a flip.
 const cache=opt.preview&&opt.previewCache
 const same=cache&&cache.planes===planes&&cache.W===W&&cache.H===H&&cache.s===s&&cache.dz===dz
 const N=W*H,original=same?cache.layer:planes.map((a,i)=>{
  if(i%10===0)report('定位细胞表面',i/L*.3)
  let m=cv.matFromArray(H,W,a.length===a.byteLength?cv.CV_8U:cv.CV_16U,a)
  cv.GaussianBlur(m,m,new cv.Size(0,0),.28/s)
  let f=(m.type()===cv.CV_8U?m.data:m.data16U).slice();m.delete();return f
 })
 report('估计局部背景和信噪比',.3)
 const fieldBase=same?cache.fieldBase:localSurfaceReference(original,W,H,s)
 const field=localSurfaceThresholds(fieldBase,opt.thresholdScale??1)
 const surfaceInfo=field.info,th=Math.max(.5,surfaceInfo.p50)
 report('比较首层和末层的表面形态与壁信号',.31)
 const order=opt.order||'auto'
 const orientation=same&&cache.orientation.requested===order?{...cache.orientation}:
  surfaceOrientation(planes,original,W,H,L,s,dz,field.reference[(H>>1)*W+(W>>1)],order,field.reference)
 if(cache)Object.assign(cache,{planes,W,H,s,dz,layer:original,fieldBase,orientation:{...orientation}})
 const {first,last}=orientation,reverse=orientation.selected==='bottom'
 const layer=reverse?original.slice().reverse():original
 const raw=reverse?planes.slice().reverse():planes
 report('核对三维表面连续性',.32)
 const top=surfaceDepth(layer,W,H,s,dz,field)
 // Compute the alternative using the same hand-painted mask. A toggle only
 // changes the automatic mask, never the fluorescence values or depth range.
 const auto=new Uint8Array(N),off=new Uint8Array(N),enabled=opt.denoise!==false
 detectSpikes(W,H,L,s,dz,top,auto,layer,th,field.level)
 const baseMask=enabled?auto:off
 const getSurface=mask=>{
  const repaired=top.slice()
  if(mask!==off||opt.erase)repairSpikes(W,H,L,s,dz,repaired,mask,opt.erase)
  return projectSurface(raw,W,H,L,s,dz,repaired,th,field.level)
 }
 report('沿表面法线投影 2–4 µm',.42)
 const base=getSurface(baseMask)
 if(opt.preview)return {W,H,L,s,dz,...base,th,reverse,removed:baseMask,orientation,surfaceInfo}
 const other=auto.some(Boolean)?getSurface(enabled?off:auto):null
 const alternative=other?.signal||null
 let peak=-1,local=null,removed=baseMask,current=base
 // Choose a single peak within the SAM, or within a 4 µm margin if the
 // interior has no candidate. Use the actual change of surface height with
 // the user's painted mask applied in both projections.
 if(other){
  let key=-1,strength=0,fallback=-1
  if(opt.localNoise){
   const {x,y}=opt.localNoise
   must(Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&x<W&&y>=0&&y<H&&auto[y*W+x],'局部修复点已失效，请重新检查表面。')
   key=y*W+x
  }else{
   const poly=opt.poly||propose({W,H,L,s,dz,...base},opt)
   const roi=scanPoly({W,H},poly)
   let rank=0
   for(let j=0;j<N;j++)if(auto[j]&&!opt.erase?.[j]){
    const shift=Math.abs(base.ht[j]-other.ht[j])*dz
    if(shift>fallback){peak=j;fallback=shift}
    if(shift<.05)continue
    const bucket=roi[j]?2:nearOutline(j%W,Math.floor(j/W),poly,4/s)?1:0
    if(bucket&&(bucket>rank||bucket===rank&&shift>strength)){
     key=j;rank=bucket;strength=shift
    }
   }
  }
  if(key>=0){
   const region=spikeRegion(auto,W,H,key),toggled=baseMask.slice()
   for(const j of region)toggled[j]^=1
   // Preview and application use the exact same interpolation, Gaussian
   // surface and projection. Do not splice pixels from the global toggle.
   const changed=getSurface(toggled)
   if(opt.localNoise){removed=toggled;current=changed}
   if(region.some(j=>changed.signal[j]!==base.signal[j])){
    peak=key
    local={x:key%W,y:Math.floor(key/W),region:Uint32Array.from(region),
     signal:opt.localNoise?base.signal:changed.signal,active:!!opt.localNoise}
   }
  }
 }else must(!opt.localNoise,'原图未检测到可修复的突出点。')
 const {ht}=current,height=new Uint8Array(N)
 for(let j=0;j<N;j++)height[j]=Math.round(255*(1-ht[j]/L))
 // Store only selected orthogonal slices, never retain the raw volume.
 const section=(alongX,line)=>{
  const width=alongX?W:H,gray=new Uint8ClampedArray(width*L),surface=[]
  for(let k=0;k<width;k++){
   const j=alongX?line*W+k:k*W+line
   for(let z=0;z<L;z++)gray[z*width+k]=raw[z][j]*72/th
   if(ht[j]<L-1)surface.push([k,ht[j]-current.offset/dz])
  }
  return {width,line,gray,surface,axis:alongX?'XZ':'YZ'}
 }
 const slices=[section(true,H>>1),section(false,W>>1)]
 if(peak>=0)slices.push(section(true,Math.floor(peak/W)))
 else slices.push(section(true,Math.floor(H*.3)))
 const evidence={auto,alternative,local,height,slices,L,dz,first,last,peak,th,enabled}
 return {W,H,L,s,dz,...current,th,reverse,removed,orientation,evidence,surfaceInfo}
}
function nearOutline(x,y,p,r){
 for(let j=0;j<p.length;j++){
  const [a,b]=p[j],[u,v]=p[(j+1)%p.length],dx=u-a,dy=v-b
  const t=clamp(((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy||1),0,1)
  if((x-a-dx*t)**2+(y-b-dy*t)**2<=r*r)return true
 }
 return false
}
function spikeRegion(mask,W,H,key){
 const list=[key],seen=new Uint8Array(W*H)
 seen[key]=1
 for(let k=0;k<list.length;k++){
  const j=list[k],x=j%W,y=Math.floor(j/W)
  for(let v=Math.max(y-1,0);v<=Math.min(y+1,H-1);v++)
  for(let u=Math.max(x-1,0);u<=Math.min(x+1,W-1);u++){
   const next=v*W+u
   if(mask[next]&&!seen[next]){list.push(next);seen[next]=1}
  }
 }
 return list
}
// Smoothed depth must not include the L sentinel as measured tissue.
// Keep the field for derivatives separate so a single missing column
// never produces a steep false normal along a genuine outer cell wall.
function supportedHeights(top,W,H,L,s){
 const N=W*H,weight=new Float32Array(N),values=new Float32Array(N)
 let valid=0
 for(let j=0;j<N;j++)if(top[j]<L-1){
  weight[j]=1;values[j]=top[j];valid++
 }
 const ht=blur(values,W,H,1.4/s)
 if(valid===N)return {ht,coverage:null}
 const coverage=blur(weight,W,H,1.4/s)
 for(let j=0;j<N;j++)ht[j]=coverage[j]>.01?ht[j]/coverage[j]:L
 return {ht,coverage}
}
function projectSurface(raw,W,H,L,s,dz,top,th,levels=null){
 const N=W*H
 const {ht,coverage}=supportedHeights(top,W,H,L,s),proj=new Float32Array(N),quality=new Float32Array(N),offset=.9
 const src=raw
 // Sample the original intensity along the inward unit normal, including both
 // endpoints. Match the Project Signal convention of dividing by the step count.
 // The origin is the exported mesh surface, including the known vertex offset.
 for(let y=1;y<H-1;y++)for(let x=1;x<W-1;x++){
  const j=y*W+x,Z=ht[j]-offset/dz,dx=(ht[j+1]-ht[j-1])*dz/(2*s),dy=(ht[j+W]-ht[j-W])*dz/(2*s),n=Math.sqrt(dx*dx+dy*dy+1)
  if(ht[j]>=L-1||coverage&&coverage[j]<(top[j]>=L-1 ? .72 : .40))continue
  const X=-dx/(s*n),Y=-dy/(s*n),T=1/(dz*n)
  const ax=Math.round(x+4*X)-Math.round(x+2*X),ay=Math.round(y+4*Y)-Math.round(y+2*Y),az=Math.round(Z+4*T)-Math.round(Z+2*T)
  const steps=Math.floor(2*Math.sqrt(ax*ax+ay*ay+az*az)+3)
  let sum=0
  for(let i=0;i<=steps;i++){
   const a=4-2*i/steps
   const u=Math.round(x+a*X),v=Math.round(y+a*Y),w=Math.round(Z+a*T)
   if(u>=0&&u<W&&v>=0&&v<H&&w>=0&&w<L)sum+=src[w][u+v*W]
  }
  proj[j]=sum/steps
  quality[j]=n
 }
 if(coverage)for(let j=0;j<N;j++)if(!quality[j])ht[j]=L
 const g=blur(proj,W,H,.215/s),bg=blur(g,W,H,2.7/s),signal=new Uint8Array(N)
 for(let i=0;i<N;i++)signal[i]=Math.min(255,Math.round(125*g[i]/(bg[i]+(levels?levels[i]:th)*.08)))
 return {ht,proj,signal,quality,offset}
}
// Estimate the height above a sloping local plane with four opposite
// pairs. A crest in only one direction may be a real ridge or wall.
function detectSpikes(W,H,L,s,dz,top,removed,layer,th,levels=null){
 const makeRing=r=>{
  const R=Math.max(2,Math.round(r/s)),D=Math.round(R/Math.SQRT2)
  return {R,rays:[R,R*W,D*(W+1),D*(W-1)]}
 }
 const inner=makeRing(2.2),mid=makeRing(3.6),outer=makeRing(5.4)
 function above(j,z,ring){
  let low=Infinity,next=Infinity,high=-Infinity
  for(const d of ring.rays){
   const a=top[j-d],b=top[j+d]
   if(a>=L-1||b>=L-1||Math.abs(a-b)*dz>10)return 0
   const h=((a+b)*.5-z)*dz
   if(h<=.35)return 0
   if(h<low){next=low;low=h}
   else if(h<next)next=h
   high=Math.max(high,h)
  }
  // Second-smallest residual requires support from 3 of 4 directions.
  return high-low<1.75&&low>.4?next:0
 }
 const seed=new Uint8Array(W*H),R=mid.R
 for(let y=R;y<H-R;y++)for(let x=R;x<W-R;x++){
  const j=y*W+x,z=top[j]
  if(z>=L-1)continue
  const b=above(j,z,mid)
  const a=above(j,z,inner)
  if(b<=.5&&a<=.75)continue
  const c=x>=outer.R&&y>=outer.R&&x<W-outer.R&&y<H-outer.R?above(j,z,outer):0
  // Real domes rise gradually. For an extra (weaker) candidate the
  // prominence must already be substantial on the smaller of two rings.
  const compact=a>.75&&b>.65&&a>.58*b
  const wider=b>.65&&c>1.2&&b>.55*c
  if(b<=1&&!compact&&!wider)continue
  let peak=0
  for(let i=z;i<=Math.min(L-1,z+Math.ceil(3.5/dz));i++)peak=Math.max(peak,layer[i][j])
  const limit=levels?levels[j]:th
  if(peak>limit*(compact||wider?2.75:3.35))seed[j]=1
 }
 // Reject single-pixel noise and broad structures. Grow the mask only
 // around a supported peak, including dimmer shoulders of the same cap.
 const support=[],nbr=[1,-1,W,-W,W+1,W-1,1-W,-1-W]
 for(let j=0;j<seed.length;j++)if(seed[j]===1){
  support.length=0;support.push(j);seed[j]=2
  for(let k=0;k<support.length;k++)for(const d of nbr){
   const q=support[k]+d
   if(seed[q]===1){seed[q]=2;support.push(q)}
  }
  if(support.length*s*s<.52||support.length*s*s>36)for(const q of support)seed[q]=0
 }
 const m=cv.matFromArray(H,W,cv.CV_8U,seed)
 const r=Math.max(1,Math.round(1.8/s)),kernel=cv.getStructuringElement(cv.MORPH_ELLIPSE,new cv.Size(r*2+1,r*2+1))
 cv.dilate(m,m,kernel)
 const flags=m.data
 for(let j=0;j<removed.length;j++)removed[j]=flags[j]&&top[j]<L-1?1:0
 kernel.delete();m.delete()
}
function repairSpikes(W,H,L,s,dz,top,removed,erase){
 if(erase)must(erase.length===W*H,'涂抹尺寸与原图不一致。')
 // Interpolate height only inside the mask. Do not synthesize fluorescence.
 const bad=[]
 for(let y=1;y<H-1;y++)for(let x=1;x<W-1;x++){
  const j=y*W+x
  if(removed[j]||erase?.[j])bad.push(j)
 }
 if(!bad.length)return
 const t=top.slice()
 const passes=Math.min(Math.ceil(34/s),Math.ceil(1.5e7/bad.length))
 for(let it=0;it<passes;it++){
  let change=0
  for(let j of bad){
   let target=.25*(t[j-1]+t[j+1]+t[j-W]+t[j+W])
   let e=(target-t[j])*1.77
   t[j]+=e;change=Math.max(change,Math.abs(e))
  }
  if(change*dz<.003)break
 }
 for(let j of bad)if(t[j]<L-1&&t[j]>top[j])top[j]=t[j]
}
