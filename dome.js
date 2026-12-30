// Surface heights are distances *down* from the outside of the stack. A
// meristem valley is therefore a local maximum in the smoothed depth profile.
// A ray without a sustained turn supplies no positive boundary evidence.
function propose(im,opt={}){
 const {W,H,L,s,dz,ht}=im
 const x0=Math.floor(W/2),y0=Math.floor(H/2)
 const save=(poly,method,cx=x0,cy=y0,peakX=cx,peakY=cy,coverage=0)=>{
  const radius=Math.sqrt(polyArea(poly)/Math.PI)*s
  let warning=''
  // Flag small or poorly supported fits. Forcing a typical diameter would
  // hide real stage differences and include adjacent primordia.
  if(method!=='manual-radius'){
   if(radius<.09*Math.min(W,H)*s)warning='自动选区相对视野偏小，请检查 Z 方向、层距和侧面谷底。'
   else if(method==='fallback'||coverage<.38)warning='能确认谷底的方向较少，请检查侧面并调整范围。'
  }
  im.domeInfo={method,cx,cy,peakX,peakY,radius,coverage,warning}
  return poly
 }
 const fallback=()=>save(legacyPropose(im,opt),'fallback')
 if(opt.radius)return save(legacyPropose(im,opt),'manual-radius')
 // A broad low point in depth is more reliable than the brightest voxel.
 // Avoid jumping to a primordium higher than the central dome.
 const surface=blur(ht,W,H,2.1/s)
 const search=Math.min(17/s,.19*Math.min(W,H))
 let peakX=x0,peakY=y0,min=Infinity
 for(let y=y0-Math.floor(search);y<=y0+search;y++)
 for(let x=x0-Math.floor(search);x<=x0+search;x++){
  const r2=(x-x0)**2+(y-y0)**2
  if(r2>search*search)continue
  const depth=surface[y*W+x]*dz+.16*r2/(search*search)
  if(depth<min){peakX=x;peakY=y;min=depth}
 }
 if(!Number.isFinite(min)||min>(L-3)*dz)return fallback()
 const count=180,unit=2*Math.PI/count
 const cos=Array.from({length:count},(_,i)=>Math.cos(i*unit)),sin=cos.map((_,i)=>Math.sin(i*unit))
 const step=.5,max=Math.min(72,Math.min(W,H)*s*.51)
 const bilinear=(x,y)=>{
  const j=Math.floor(y)*W+Math.floor(x),u=x%1,v=y%1
  return dz*((1-v)*((1-u)*surface[j]+u*surface[j+1])+v*((1-u)*surface[j+W]+u*surface[j+W+1]))
 }
 function rays(cx,cy){
  const out=[]
  for(let i=0;i<count;i++){
   const a=cos[i],b=sin[i],z=[]
   let stop=max
   for(let j=0;j*step<=max;j++){
    const x=cx+j*step*a/s,y=cy+j*step*b/s
    if(x<3||y<3||x>=W-4||y>=H-4){stop=Math.max(0,(j-1)*step);break}
    const d=bilinear(x,y)
    if(!Number.isFinite(d)||d>=(L-1.6)*dz){stop=Math.max(0,(j-1)*step);break}
    z.push(d)
   }
   let valley=null
   // Ignore tiny terraces and one-slice jitter. Confirm a downhill flank
   // into the groove and an uphill flank after it before admitting a radius.
   for(let j=24;j+6<z.length;j++){
    if(z[j]<z[j-1]||z[j]<=z[j+1]||z[j]-z[0]<2.2)continue
    const fall=z[j]-z[j-10]
    const rise=z[j]-Math.min(...z.slice(j+5,j+19))
    if(fall<.48||rise<Math.max(.6,dz)||z[j]-z[j+5]<.08)continue
    valley=j*step;break
   }
   out.push({valley,stop})
  }
  return out
 }
 // Use the first local trough in each direction. Fit a circle robustly to
 // those points so natural tilt need not shift the entire ROI to the peak.
 const start=rays(peakX,peakY)
 const hits=start.flatMap(({valley:r},i)=>r?[{x:r*cos[i],y:r*sin[i]}]:[])
 if(hits.length<count*.20)return fallback()
 let u=0,v=0
 for(let k=0;k<10;k++){
  const rs=hits.map(p=>Math.hypot(p.x-u,p.y-v)),r=quant(rs,.5)
  let dx=0,dy=0,w=0
  for(let i=0;i<hits.length;i++){
   const a=hits[i],d=rs[i]
   if(!d)continue
   const e=clamp(d-r,-.18*r,.18*r)
   dx+=e*(a.x-u)/d;dy+=e*(a.y-v)/d;w++
  }
  if(!w)return fallback()
  u+=dx/w;v+=dy/w
  const q=Math.min(1,Math.min(10,r*.24)/(Math.hypot(u,v)||1))
  u*=q;v*=q
 }
 // A short prior toward the acquisition centre prevents incomplete arcs
 // from pulling the fit toward a single prominent neighboring primordium.
 const cx=peakX+.72*u/s+.12*(x0-peakX),cy=peakY+.72*v/s+.12*(y0-peakY)
 const profiles=rays(cx,cy)
 const detected=profiles.flatMap(p=>p.valley?[p.valley]:[])
 const coverage=detected.length/count
 if(coverage<.20)return fallback()
 const typical=quant(detected,.45)
 const smaller=detected.filter(r=>r>=.70*typical&&r<=1.2*typical)
 if(smaller.length<Math.max(16,detected.length*.45))return fallback()
 // Choose a near-circular common radius from the closer supported valleys.
 // A local groove can limit it, never expand it into the organ beyond.
 const common=quant(smaller,.15)
 const circular=(i,d)=>profiles[(i+d+count)%count]
 const r=profiles.map((p,i)=>{
  const local=Array.from({length:9},(_,k)=>circular(i,k-4).valley).filter(Boolean)
  const edge=local.length>=3?quant(local,.5):null
  const support=edge&&edge>.64*common?edge:common
  return Math.min(p.stop,common*.75+support*.25,common*1.03,support)
 })
 const points=[]
 for(let i=0;i<count;i+=6){
  let radius=0
  for(let d=-8;d<=8;d++)radius+=r[(i+d+count)%count]*(9-Math.abs(d))/81
  const local=Array.from({length:5},(_,k)=>circular(i,k-2).valley).filter(Boolean)
  if(local.length>=3){
   const limit=quant(local,.5)
   if(limit>.64*common)radius=Math.min(radius,limit)
  }
  radius=Math.min(radius,profiles[i].stop)
  if(!Number.isFinite(radius)||radius<6)return fallback()
  points.push([clamp(cx+radius*cos[i]/s,3,W-4),clamp(cy+radius*sin[i]/s,3,H-4)])
 }
 if(!validPoly(points))return fallback()
 save(points,'valley',cx,cy,peakX,peakY,coverage)
 // The 0.9 outline is final. Derive review-only indicators from the very
 // same sampled profiles, without changing any coordinates or fit terms.
 const radii=points.map(([x,y])=>Math.hypot(x-peakX,y-peakY)*s)
 const interpolated=points.map((_,k)=>{
  const local=Array.from({length:5},(_,j)=>circular(k*6,j-2).valley).filter(Boolean)
  return local.length<3||quant(local,.5)<=.64*common
 })
 let gap=0,run=0
 for(let j=0;j<2*count;j++){
  run=profiles[j%count].valley?0:run+1
  gap=Math.max(gap,run)
 }
 Object.assign(im.domeInfo,{interpolated,minRadius:Math.min(...radii),maxRadius:Math.max(...radii),
  largestGapDeg:gap*360/count,textureUsed:false})
 return points
}
