// Measurements on the original fluorescence stack. The two geometries are height fields
// on the original XY raster. Z indices increase inwards after orienting planes.
// Only the fitted interface, its support and the safe band are regularized.
function l2Sampler(stack,im){
 const {W,H,L}=im
 must(stack.W===W&&stack.H===H&&stack.L===L&&stack.planes.length===L,'L2 原图和 L1 曲面尺寸不一致。')
 const src=im.reverse?stack.planes.slice().reverse():stack.planes
 return (x,y,z)=>{
  if(!(x>=0&&x<W-1&&y>=0&&y<H-1&&z>=0&&z<L-1))return NaN
  const i=x|0,j=y|0,k=z|0,a=x-i,b=y-j,c=z-k,u=i+W*j,v=u+W,p=src[k],q=src[k+1]
  return (1-c)*((1-b)*((1-a)*p[u]+a*p[u+1])+b*((1-a)*p[v]+a*p[v+1]))+
          c*((1-b)*((1-a)*q[u]+a*q[u+1])+b*((1-a)*q[v]+a*q[v+1]))
 }
}
function l2Median(pairs){
 if(!pairs.length)return null
 pairs.sort((a,b)=>a[0]-b[0])
 let target=pairs.reduce((a,p)=>a+p[1],0)/2
 for(const [v,w] of pairs)if((target-=w)<=0)return v
 return pairs.at(-1)[0]
}
function estimateL2(stack,im,poly,report=()=>{},labels=null){
 const {W,H,L,ht,s,dz,quality,signal}=im,N=W*H
 const sample=l2Sampler(stack,im),mask=scanPoly(im,poly),roi=boundsOf(poly)
 const radius=Math.ceil(10/s),margin=Math.ceil(22/s)
 const x0=Math.max(1,Math.floor(roi.x0)-radius),x1=Math.min(W-2,Math.ceil(roi.x1)+radius)
 const y0=Math.max(1,Math.floor(roi.y0)-radius),y1=Math.min(H-2,Math.ceil(roi.y1)+radius)
 const height=new Float32Array(N).fill(L),confidence=new Uint8Array(N)
 const depth=new Float32Array(N),room=new Float32Array(N)
 const model={W,H,L,mask,height,confidence,room,depth,x0,x1,y0,y1}
 const stride=Math.max(1,Math.round(.75/s)),step=Math.min(.55,Math.max(.24,dz/2))
 const xStart=Math.max(1,Math.floor(roi.x0)-margin),xEnd=Math.min(W-2,Math.ceil(roi.x1)+margin)
 const yStart=Math.max(1,Math.floor(roi.y0)-margin),yEnd=Math.min(H-2,Math.ceil(roi.y1)+margin)
 const w=1+Math.floor((xEnd-xStart)/stride),h=1+Math.floor((yEnd-yStart)/stride)
 const nodes=new Array(w*h),hist=new Float64Array(Math.ceil(16/step))
 const power=new Float64Array(hist.length),votes=new Float64Array(hist.length)
 // Independent profiles are signed, not selected maxima. Keep one sample
 // per ~0.6 µm for a lateral-coherence check after estimating the layer.
 const jump=Math.max(1,Math.round(.6/step)),nb=Math.ceil(hist.length/jump)
 const band=new Float32Array(w*h*nb)
 const ray=new Float64Array(Math.ceil(24/step)),sm=new Float64Array(ray.length)
 const cellMap=new Map()
 const nearby=[[1,0],[0,1],[-1,0],[0,-1],[1,1],[-1,-1],[-1,1],[1,-1]]
 const idAt=(x,y)=>labels?(labels[y*W+x]||labels[(y&~1)*W+(x&~1)]||0):0
 const acceptable=j=>ht[j]>=0&&ht[j]<L-1&&(!quality||quality[j]>0)
 report('沿 L1 法线寻找层间荧光峰',.02)
 // A periclinal wall should have a trough on both sides. Disfavor rays on
 // bright L1 side walls, and use local contrasts rather than a global intensity.
 const span=Math.ceil(2.2/step),dist=Math.ceil(Math.max(1.7,dz*1.5)/step)
 let measured=0
 for(let gy=0;gy<h;gy++){
  const y=yStart+gy*stride
  for(let gx=0;gx<w;gx++){
   const x=xStart+gx*stride,j=y*W+x
   if(!acceptable(j)||!acceptable(j+1)||!acceptable(j-1)||!acceptable(j-W)||!acceptable(j+W))continue
   const dx=(ht[j+1]-ht[j-1])*dz/(2*s),dy=(ht[j+W]-ht[j-W])*dz/(2*s),n=Math.sqrt(dx*dx+dy*dy+1)
   if(n>3.4)continue
   const z=ht[j]-(im.offset??.9)/dz,ux=-dx/(s*n),uy=-dy/(s*n),uz=1/(dz*n)
   let len=0,begin=-1
   for(let k=0;k<ray.length;k++){
    const d=k*step,v=sample(x+d*ux,y+d*uy,z+d*uz)
    if(!Number.isFinite(v)){if(begin<0)continue;break}
    if(begin<0)begin=k
    ray[k]=v;len=k+1
   }
   if(begin<0||len-begin<dist+3)continue
   for(let k=begin+1;k<len-1;k++)
    sm[k]=k>=begin+2&&k<len-2&&step<=.38?
     (ray[k-2]+4*ray[k-1]+6*ray[k]+4*ray[k+1]+ray[k+2])/16:
     (ray[k-1]+ray[k]*2+ray[k+1])*.25
   const peaks=[]
   let sum=0
   for(let k=Math.max(begin+3,Math.ceil(2.3/step));k<len-3;k++){
    const v=sm[k]
    if(v<=0||v<sm[k-1]||v<=sm[k+1])continue
    let l=v,r=v
    for(let m=Math.max(begin+1,k-span);m<k;m++)l=Math.min(l,sm[m])
    for(let m=k+1;m<=Math.min(len-2,k+span);m++)r=Math.min(r,sm[m])
    const prom=(v-Math.max(l,r))/v
    if(prom<.105)continue
    const delta=.5*(sm[k-1]-sm[k+1])/(sm[k-1]+sm[k+1]-2*v)
    const d=(k+delta)*step
    const q=Math.min(1,(prom-.09)*2.3)
    peaks.push({d,q,order:1/(1+sum)})
    sum+=q*1.7
   }
   const label=idAt(x,y),index=gy*w+gx
   const inner=signal?1-.75*Math.min(1,Math.max(0,(signal[j]-80)/115)):1
   if(label&&!cellMap.has(label))cellMap.set(label,{samples:[],adjacent:new Set()})
   nodes[index]={x,y,z,gx,gy,ux,uy,uz,n,peaks,inner,label}
   if(mask[j]){
    measured++
    let peak=0
    const end=Math.min(hist.length,len-1)
    for(let k=begin+1;k<end;k++)peak=Math.max(peak,sm[k])
    if(peak>0)for(let k=begin+1;k<end;k++){power[k]+=inner*sm[k]/peak;votes[k]+=inner}
    if(peak>0)for(let b=0;b<nb;b++){
     const k=b*jump
     if(k-2*jump<=begin||k+2*jump>=len-1)continue
     band[index*nb+b]=(sm[k]-.5*(sm[k-2*jump]+sm[k+2*jump]))/peak
    }
    for(const {d,q,order} of peaks){
     const bin=Math.round(d/step)
     if(bin<hist.length)hist[bin]+=q*inner*order
    }
   }
  }
 }
 // Infer the dominant first buried wall from the specimen. Failure to find
 // a coherent band is reported as missing data; there is no offset fallback.
 let mode=0,strongest=0
 const support=Math.ceil(.9/step)
 for(let k=0;k<hist.length;k++){
  let score=0
  for(let i=Math.max(0,k-support);i<=Math.min(hist.length-1,k+support);i++)
   score+=hist[i]*(1-Math.abs(i-k)/(support+1))
  if(score>strongest){mode=k*step;strongest=score}
 }
 if(!mode||strongest<Math.max(3,measured*.012))return model
 // Uniform noise can produce prominent maxima on every ray. Check for
 // a supported rise and fall in the normalized profiles before trusting them.
 let prominence=0
 for(let k=0;k<hist.length;k++)power[k]/=votes[k]||1
 for(let k=0;k<hist.length;k++)if(votes[k]>measured*.12&&Math.abs(k*step-mode)<1.7&&k*step>=2.3){
  let left=power[k],right=power[k]
  for(let m=Math.max(0,k-2*span);m<=Math.min(hist.length-1,k+2*span);m++){
   if(votes[m]<measured*.12)continue
   if(m<k)left=Math.min(left,power[m])
   else right=Math.min(right,power[m])
  }
  prominence=Math.max(prominence,power[k]-Math.max(left,right))
 }

 // Searching the first peak can make random noise look like a coherent
 // shallow layer. Adjacent rays must share *signed* rises and falls before
 // applying a smoothness prior, even if their chosen peaks happen to agree.
 let pairs=0,dot=0
 const startBin=Math.ceil(Math.max(2.3,mode-2)/(step*jump)),endBin=Math.min(nb-1,Math.floor((mode+2)/(step*jump)))
 for(let i=0;i<nodes.length;i++){
  const p=nodes[i]
  if(!p||!mask[p.y*W+p.x])continue
  for(const d of [1,w]){
   const v=nodes[i+d]
   if(!v||!mask[v.y*W+v.x]||d===1&&v.gx===0)continue
   let aa=0,ab=0,bb=0
   for(let b=startBin;b<=endBin;b++){
    const a=band[i*nb+b],c=band[(i+d)*nb+b]
    aa+=a*a;bb+=c*c;ab+=a*c
   }
   if(aa*bb>1e-10){pairs++;dot+=ab/Math.sqrt(aa*bb)}
  }
 }
 if(!pairs||dot/pairs<Math.max(.10,3/Math.sqrt(pairs)))return model
 report('结合细胞邻接与三维界面连续性',.36)
 const tolerance=Math.max(.9,.18*mode)
 function choose(p,prior,sd,initial=false){
  let best=0,hit=null
  for(const peak of p.peaks){
   const diff=(peak.d-prior)/sd
   if(Math.abs(diff)>2.4)continue
   const score=peak.q*(initial?peak.order**1.7:.4+.6*peak.order)*Math.exp(-.5*diff*diff)
   if(score>best){best=score;hit=peak}
  }
  p.weight=best*p.inner;p.d=hit?.d
 }
 for(const p of nodes)if(p){
  choose(p,mode,tolerance*1.8,true)
  if(!p.label)continue
  const cell=cellMap.get(p.label)
  if(p.d&&p.weight>.08)cell.samples.push([p.d,p.weight])
  for(const [dx,dy] of nearby){
   if(p.gx+dx<0||p.gx+dx>=w)continue
   const label=nodes[(p.gy+dy)*w+p.gx+dx]?.label
   if(label&&label!==p.label)cell.adjacent.add(label)
  }
 }
 // Large thickness variations can flatten the global intensity profile.
 // In that case require strong local agreement between independent rays.
 if(prominence<.035){
  let agree=0,neighborCount=0
  for(const p of nodes)if(p&&mask[p.y*W+p.x]){
   for(const [dx,dy] of [[1,0],[0,1]]){
    if(p.gx+dx>=w)continue
    const neighbor=nodes[(p.gy+dy)*w+p.gx+dx]
    if(!neighbor)continue
    neighborCount++
    if(p.weight>.10&&neighbor.weight>.10&&Math.abs(p.d-neighbor.d)<.7)agree++
   }
  }
  if(agree<Math.max(4,2*neighborCount/3))return model
 }
 for(const c of cellMap.values())c.own=l2Median(c.samples)
 for(const c of cellMap.values()){
  const others=[...c.adjacent].map(id=>cellMap.get(id).own).filter(Boolean)
  const other=l2Median(others.map(d=>[d,1]))
  c.prior=c.own&&other?(.72*c.own+.28*other):c.own||other
 }
 // Robust neighborhood fitting starts from raw peaks and never propagates
 // an unsupported inferred surface through a dark area.
 const local=Math.max(2,Math.round(2.4/(s*stride)))
 for(const p of nodes)if(p){
  const neighborhood=[]
  let total=0,count=0
  for(let yy=Math.max(0,p.gy-local);yy<=Math.min(h-1,p.gy+local);yy++)
   for(let xx=Math.max(0,p.gx-local);xx<=Math.min(w-1,p.gx+local);xx++){
    const v=nodes[yy*w+xx]
    if(!v)continue
    count++
    if(!v.d)continue
    const weight=v.weight*(v.label&&p.label===v.label?1.35:1)
    total+=weight;neighborhood.push([v.d,weight])
   }
  if(total<.65||!count)continue
  const cell=cellMap.get(p.label),prior=l2Median(neighborhood)
  p.prior=cell?.prior?(prior*.74+cell.prior*.26):prior
  const disagreement=neighborhood.reduce((sum,[d,w])=>sum+w*Math.min(2,Math.abs(d-prior)),0)/total
  p.support=Math.min(1,total/(count*.28))*Math.exp(-.42*(disagreement/tolerance)**2)
 }
 const gapHist=new Float64Array(hist.length)
 for(const p of nodes)if(p?.prior){
  choose(p,p.prior,Math.max(.6,tolerance*.76))
  const d=p.d??p.prior
  p.fit=p.prior+(d-p.prior)*Math.min(.8,p.weight*1.1)
  if(mask[p.y*W+p.x])for(const peak of p.peaks){
   const gap=peak.d-p.fit
   if(gap>dist*step&&gap<1.6*mode){
    const bin=Math.round(gap/step)
    if(bin<gapHist.length)gapHist[bin]+=peak.q*p.weight
   }
  }
 }
 // A bright transverse junction can give a second peak on a single
 // ray. Accept a deeper interface only with corroborating neighboring rays.
 let medianGap=mode*.85,largest=measured*.008
 for(let k=0;k<gapHist.length;k++){
  let score=0
  for(let i=Math.max(0,k-support);i<=Math.min(gapHist.length-1,k+support);i++)
   score+=gapHist[i]*(1-Math.abs(i-k)/(support+1))
  if(score>largest){largest=score;medianGap=k*step}
 }
 for(const p of nodes)if(p?.fit){
  let best=.13
  for(const peak of p.peaks){
   const gap=peak.d-p.fit
   if(gap<dist*step||gap>1.6*mode)continue
   const score=peak.q*Math.exp(-.5*((gap-medianGap)/tolerance)**2)
   if(score>best){p.second=gap;best=score}
  }
 }
 report('重建独立 L2 曲面与局部厚度',.63)
 // A normal ray generally lands at a different XY than its L1 origin.
 // Splat measured 3D points onto the target raster, not their original sites.
 const mass=new Float32Array(w*h),zsum=new Float32Array(w*h),dsum=new Float32Array(w*h)
 const qsum=new Float32Array(w*h),gsum=new Float32Array(w*h)
 for(const p of nodes)if(p?.fit){
  const d=p.fit,X=p.gx+d*p.ux/stride,Y=p.gy+d*p.uy/stride,z=p.z+d*p.uz
  const a=Math.floor(X),b=Math.floor(Y)
  const weight=p.support*(.30+.70*p.weight)
  const gp=p.second&&p.second>.42*medianGap&&p.second<1.6*medianGap?p.second:medianGap
  const cert=p.support*(.25+.75*Math.min(1,p.weight*1.25))*Math.min(1,1.5/p.n)
  for(let yy=b;yy<=b+1;yy++)for(let xx=a;xx<=a+1;xx++){
   if(xx<0||xx>=w||yy<0||yy>=h)continue
   const j=yy*w+xx,k=weight*(1-Math.abs(xx-X))*(1-Math.abs(yy-Y))
   mass[j]+=k;zsum[j]+=k*z;dsum[j]+=k*d;qsum[j]+=k*cert;gsum[j]+=k*gp
  }
 }
 // A compact smoothing kernel removes spurious kinks in the normal field.
 const ht2=new Float32Array(w*h),confidence2=new Float32Array(w*h)
 const depth2=new Float32Array(w*h),gap2=new Float32Array(w*h)
 const sigma=1.12/(stride*s),range=Math.ceil(2.2*sigma)
 const offsets=[]
 for(let dy=-range;dy<=range;dy++)for(let dx=-range;dx<=range;dx++)
  if(dx*dx+dy*dy<=range*range)offsets.push([dx,dy,Math.exp(-(dx*dx+dy*dy)/(2*sigma*sigma))])
 for(let gy=0;gy<h;gy++)for(let gx=0;gx<w;gx++){
  let weight=0,z=0,q=0,d=0,g=0
  const j=gy*w+gx
  for(const [dx,dy,k] of offsets){
   if(gx+dx<0||gx+dx>=w||gy+dy<0||gy+dy>=h)continue
   const i=j+dy*w+dx
   weight+=k*mass[i];z+=k*zsum[i];q+=k*qsum[i];d+=k*dsum[i];g+=k*gsum[i]
  }
  if(weight<.14)continue
  ht2[j]=z/weight;depth2[j]=d/weight
  confidence2[j]=Math.min(1,weight/1.4)*q/weight
  gap2[j]=Math.min(1.20*mode,g/weight)
 }
 const interp=(a,i,u,v)=>(1-v)*((1-u)*a[i]+u*a[i+1])+v*((1-u)*a[i+w]+u*a[i+w+1])
 for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
  const j=y*W+x
  if(!acceptable(j))continue
  const a=(x-xStart)/stride,b=(y-yStart)/stride,gx=Math.floor(a),gy=Math.floor(b)
  if(gx>=w-1||gy>=h-1)continue
  const i=gy*w+gx,u=a-gx,v=b-gy
  if(!ht2[i]||!ht2[i+1]||!ht2[i+w]||!ht2[i+w+1])continue
  const z=interp(ht2,i,u,v)
  if(z>=L-1||z<ht[j]+.7/dz)continue
  height[j]=z;depth[j]=interp(depth2,i,u,v);room[j]=interp(gap2,i,u,v)
  confidence[j]=Math.max(1,Math.round(255*interp(confidence2,i,u,v)))
 }
 report('沿 L2 法线采样原始荧光',.94)
 return model
}
function projectL2(stack,im,model,{depth=2.6,thickness=1.4,patches=[]}={}){
 const {W,H,L,s,dz}=im,N=W*H
 const {x0,x1,y0,y1,height,mask,room}=model
 must(model.W===W&&model.H===H&&model.L===L,'L2 预览与原图尺寸不一致。')
 must(depth>0&&thickness>0&&Number.isFinite(depth+thickness),'请检查 L2 投影深度与厚度。')
 const sample=l2Sampler(stack,im),surface=height.slice()
 const ht=new Float32Array(N).fill(L),quality=new Float32Array(N),proj=new Float32Array(N)
 const confidence=new Uint8Array(N),signal=new Uint8Array(N)
 for(const p of patches){
  const {x,y,delta,radius}=p,r=radius/s
  must(Number.isFinite(x+y+delta+r)&&r>0,'L2 局部调整无效。')
  for(let yy=Math.max(y0,Math.ceil(y-r));yy<=Math.min(y1,y+r);yy++)
   for(let xx=Math.max(x0,Math.ceil(x-r));xx<=Math.min(x1,x+r);xx++){
    const j=yy*W+xx,t=1-((x-xx)**2+(y-yy)**2)/(r*r)
    if(t<=0||height[j]>=L-1)continue
    const lower=Math.max(im.ht[j]+.7/dz,height[j]-model.depth[j]*.55/dz)
    const upper=Math.min(L-1.001,height[j]+room[j]*.65/dz)
    surface[j]=Math.min(upper,Math.max(lower,surface[j]+(delta/dz)*t*t))
   }
 }
 let total=0,valid=0,reliable=0
 const bins=new Uint32Array(401)
 for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
  const j=y*W+x,Z=surface[j]
  if(mask[j])total++
  if(Z>=L-1||surface[j-1]>=L-1||surface[j+1]>=L-1||surface[j-W]>=L-1||surface[j+W]>=L-1)continue
  const dx=(surface[j+1]-surface[j-1])*dz/(2*s),dy=(surface[j+W]-surface[j-W])*dz/(2*s),n=Math.sqrt(1+dx*dx+dy*dy)
  if(n>3.6)continue
  const ux=-dx/(s*n),uy=-dy/(s*n),uz=1/(dz*n)
  const adjustment=(Z-height[j])*dz/n
  const start=Math.max(.25,depth-.5*thickness)
  const end=Math.min(depth+.5*thickness,room[j]*.81-adjustment)
  if(end<start+.10)continue
  const steps=Math.max(1,Math.ceil((end-start)/Math.max(.16,Math.min(.36,dz*.48))))
  let sum=0
  for(let k=0;k<=steps;k++){
   const d=start+(end-start)*k/steps
   sum+=sample(x+d*ux,y+d*uy,Z+d*uz)*((k===0||k===steps) ? .5 : 1)
  }
  if(!Number.isFinite(sum))continue
  const truncated=end-start<thickness*.93
  proj[j]=sum/steps
  ht[j]=Z;quality[j]=n
  confidence[j]=Math.min(model.confidence[j],truncated||Math.abs(adjustment)>1.25||n>2.3?110:255)
  if(mask[j]){
   valid++
   if(confidence[j]>=128)reliable++
   bins[Math.min(400,Math.max(0,Math.round((model.depth[j]+adjustment)*20)))]++
  }
 }
 if(valid){
  // As for L1, linear PSF-scale denoising and local gain for display.
  // An empty measured ray remains dark. MGXM uses the raw projected mean.
  const w=x1-x0+1,h=y1-y0+1,patch=new Float32Array(w*h)
  for(let y=y0;y<=y1;y++)patch.set(proj.subarray(y*W+x0,y*W+x1+1),(y-y0)*w)
  const smooth=blur(patch,w,h,.21/s),bg=blur(smooth,w,h,2.7/s)
  const black=Math.max(.01,(im.th||0)*.08)
  for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
   const j=y*W+x,i=(y-y0)*w+x-x0
   if(proj[j]>0)signal[j]=Math.min(255,Math.round(125*smooth[i]/(bg[i]+black)))
  }
 }
 let medianDepth=null,accum=0
 if(valid)for(let i=0;i<bins.length;i++)if((accum+=bins[i])>=valid*.5){medianDepth=i/20;break}
 const info={depth,thickness,coverage:total?valid/total:0,reliable:total?reliable/total:0,medianDepth,patches:patches.length}
 return {ht,proj,signal,quality,offset:0,confidence,info}
}
