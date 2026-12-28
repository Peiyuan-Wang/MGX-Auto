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
 let parts=new Map(),xml='',W,H
 for(let off=0;off+32<=buf.byteLength;){
  let tag=txt(off,16),len=sz(off+16)
  must(len>0&&off+32+len<=buf.byteLength,'CZI 文件不完整。')
  if(tag==='ZISRAWMETADATA')xml=txt(off+288,u(off+32))
  if(tag==='ZISRAWSUBBLOCK'){
   const dim={},n=u(off+76)
   must(txt(off+48,2)==='DV'&&[0,1].includes(u(off+50))&&u(off+66)===0&&n<=10,'暂只支持单通道、未压缩的 8/16 位灰度 CZI。')
   for(let j=0;j<n;j++){let p=off+80+20*j;dim[txt(p,4)]=[u(p+4),u(p+8),u(p+16)]}
   const w=dim.X[1],h=dim.Y[1],z=dim.Z?.[0]||0,bytes=1+u(off+50)
   must(!parts.has(z)&&(!W||(W===w&&H===h))&&w*h*bytes===sz(off+40)&&dim.X[2]===w&&dim.Y[2]===h,'CZI 含拼块、多个通道或时间点，请先按通道及时间点导出灰度 TIFF 堆栈。')
   W=w;H=h
   let p=off+288+u(off+32)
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
async function readTIFF(buf){
 const d=new DataView(buf),le=d.getUint16(0)===0x4949,U=i=>d.getUint16(i,le),D=i=>d.getUint32(i,le)
 must(U(2)===42,'请使用普通多页 TIFF 堆栈，暂不支持 BigTIFF。')
 let off=D(4),planes=[],W,H,sx,sy,dz,desc=''
 while(off){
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
  W=w;H=h
  const bytes=w*h*(bits/8),pix=new Uint8Array(bytes)
  let pos=0
  for(let j=0;j<tags[273].length;j++){
   let raw=new Uint8Array(buf,tags[273][j],tags[279][j])
   if(codec!==1)raw=new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer())
   pix.set(raw,pos);pos+=raw.length
  }
  must(pos===bytes,'TIFF 层数据不完整。')
  if(bits===16&&!le)for(let i=0;i<bytes;i+=2){let a=pix[i];pix[i]=pix[i+1];pix[i+1]=a}
  planes.push(bits===16?new Uint16Array(pix.buffer):pix)
  if(planes.length===1){
   const factor=v(296,0)===3?10000:v(296,0)===2?25400:/unit=(?:micron|um|µm|μm)/i.test(desc)?1:NaN
   const phys=ax=>{let value=Number(desc.match(new RegExp('PhysicalSize'+ax+'="([^"]+)'))?.[1]),unit=desc.match(new RegExp('PhysicalSize'+ax+'Unit="([^"]+)'))?.[1]||'µm';return value*({'µm':1,'μm':1,um:1,nm:.001,mm:1000,m:1e6}[unit]||NaN)}
   sx=phys('X')||factor/v(282);sy=phys('Y')||factor/v(283);dz=phys('Z')||Number(desc.match(/spacing=([.0-9e+-]+)/)?.[1])*(/unit=(?:micron|um|µm|μm)/i.test(desc)?1:NaN)
   must(!/(?:channels|frames)=(?:[2-9]|1\d)|Size[CT]="(?:[2-9]|1\d)/i.test(desc),'请拆分通道和时间点再处理。')
  }
  off=D(off+2+12*n)
 }
 return {W,H,L:planes.length,planes,sx,sy,dz}
}
function blur(data,w,h,sigma,median=false){
 const x=cv.matFromArray(h,w,cv.CV_32F,data)
 if(median)cv.medianBlur(x,x,5)
 cv.GaussianBlur(x,x,new cv.Size(0,0),sigma)
 const a=x.data32F.slice();x.delete();return a
}
function quant(a,q){let b=Array.from(a);b.sort((u,v)=>u-v);return b[Math.floor((b.length-1)*q)]}
// Surface location from a thresholded, smoothed stack. Projection reads the original stack.
function projectVol({planes,W,H,L,sx:s,dz},opt={},report=()=>{}){
 const N=W*H,layer=planes.map((a,i)=>{
  if(i%10===0)report('定位细胞表面',i/L*.3)
  let m=cv.matFromArray(H,W,a.length===a.byteLength?cv.CV_8U:cv.CV_16U,a)
  cv.GaussianBlur(m,m,new cv.Size(0,0),.28/s)
  let f=(m.type()===cv.CV_8U?m.data:m.data16U).slice();m.delete();return f
 })
 function threshold(stride){
  let subset=[]
  for(let i=0;i<L;i+=stride)for(let j=0;j<N;j+=263)subset.push(layer[i][j])
  return quant(subset,.995)*.3
 }
 let th=threshold(1)
 must(th>0,'无法检测膜信号。')
 const level=a=>{let edges=[];for(let y=H*.39|0;y<H*.61;y+=6)for(let x=W*.39|0;x<W*.61;x+=6){let t=0;while(t<L&&a[t][y*W+x]<th)t++;edges.push(t)}return quant(edges,.5)}
 let first=level(layer),last=level([...layer].reverse())
 let reverse=opt.order==='bottom'||(opt.order||'auto')==='auto'&&first>last
 if(reverse)layer.reverse()
 const raw=reverse?planes.slice().reverse():planes
 th=threshold(3)||th
 report('估计表面高度',.32)
 const top=new Float32Array(N).fill(L)
 for(let i=L-1;i>=0;i--){let a=layer[i];for(let j=0;j<N;j++)if(a[j]>th)top[j]=i}
 const t=cv.matFromArray(H,W,cv.CV_32F,top)
 cv.medianBlur(t,t,5);top.set(t.data32F);t.delete()
 // Compute the alternative using the same hand-painted mask. A toggle only
 // changes the automatic mask, never the fluorescence values or depth range.
 const auto=new Uint8Array(N),off=new Uint8Array(N),enabled=opt.denoise!==false
 detectSpikes(W,H,L,s,dz,top,auto,layer,th)
 const baseMask=enabled?auto:off
 const getSurface=mask=>{
  const repaired=top.slice()
  if(mask!==off||opt.erase)repairSpikes(W,H,L,s,dz,repaired,mask,opt.erase)
  return projectSurface(raw,W,H,L,s,dz,repaired,th)
 }
 report('沿表面法线投影 2–4 µm',.42)
 const base=getSurface(baseMask)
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
 return {W,H,L,s,dz,...current,th,reverse,removed,evidence}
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
function projectSurface(raw,W,H,L,s,dz,top,th){
 const N=W*H
 const ht=blur(top,W,H,1.4/s),proj=new Float32Array(N),quality=new Float32Array(N),offset=.9
 const src=raw
 // Sample the original intensity along the inward unit normal, including both
 // endpoints. Match the Project Signal convention of dividing by the step count.
 // The origin is the exported mesh surface, including the known vertex offset.
 for(let y=1;y<H-1;y++)for(let x=1;x<W-1;x++){
  const j=y*W+x,Z=ht[j]-offset/dz,dx=(ht[j+1]-ht[j-1])*dz/(2*s),dy=(ht[j+W]-ht[j-W])*dz/(2*s),n=Math.sqrt(dx*dx+dy*dy+1)
  if(ht[j]>=L-1)continue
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
 const g=blur(proj,W,H,.215/s),bg=blur(g,W,H,2.7/s),signal=new Uint8Array(N)
 for(let i=0;i<N;i++)signal[i]=Math.min(255,Math.round(125*g[i]/(bg[i]+th*.08)))
 return {ht,proj,signal,quality,offset}
}
// Estimate the height above a sloping local plane with four opposite
// pairs. A crest in only one direction may be a real ridge or wall.
function detectSpikes(W,H,L,s,dz,top,removed,layer,th){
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
  if(peak>th*(compact||wider?2.75:3.35))seed[j]=1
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
