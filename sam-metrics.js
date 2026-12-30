// Input is the confirmed, native-pixel polygon and the existing height field.
// Heights count Z slices. The constant projection offset cancels in differences.
function measureSam(im,poly,cellCount){
 const out={count:cellCount,area:null,projectedArea:null,radius:null,arc:null,curvature:null,profiles:0}
 const {W,H,L,s,dz,ht}=im
 if(!Array.isArray(poly)||poly.length<3||!(s>0&&Number.isFinite(s)))return out
 let twice=0,cx=0,cy=0,low=Infinity,high=-Infinity,inside=true
 for(let i=0,j=poly.length-1;i<poly.length;j=i++){
  const [a,b]=poly[j],[x,y]=poly[i],cross=a*y-b*x
  twice+=cross;cx+=(a+x)*cross;cy+=(b+y)*cross
  low=Math.min(low,y);high=Math.max(high,y)
  if(x<0||y<0||x>W-1||y>H-1)inside=false
 }
 if(!Number.isFinite(twice)||Math.abs(twice)<1e-9)return out
 cx/=3*twice;cy/=3*twice
 out.projectedArea=Math.abs(twice)*s*s/2
 out.radius=Math.sqrt(out.projectedArea/Math.PI)
 if(!inside||!(W>1&&H>1&&dz>0&&Number.isFinite(dz))||ht?.length!==W*H)return out
 const cutoff=L==null?Infinity:L-1
 const valid=h=>Number.isFinite(h)&&h>=0&&h<cutoff

 // Retain the half plane ax + by >= c. Clipping a concave polygon can
 // produce retraced edges, which cancel in its signed area.
 function clip(p,a,b,c){
  const q=[]
  for(let i=0,j=p.length-1;i<p.length;j=i++){
   const [x,y]=p[j],[u,v]=p[i],d=a*x+b*y-c,e=a*u+b*v-c
   if((d<0)!==(e<0)){
    const t=d/(d-e)
    q.push([x+(u-x)*t,y+(v-y)*t])
   }
   if(e>=0)q.push(p[i])
  }
  return q
 }
 function fraction(p,x,y){
  let sum=0
  for(let i=0,j=p.length-1;i<p.length;j=i++)
   sum+=(p[j][0]-x)*(p[i][1]-y)-(p[j][1]-y)*(p[i][0]-x)
  return Math.abs(sum)*.5
 }
 function surfaceArea(){
  // Integrate the two planes per pixel square on the same NW–SE diagonal
  // as the 3D view, without display decimation. Clip only boundary squares.
  const edge=new Uint8Array(W),scale=(dz/s)**2
  let total=0
  for(let y=Math.floor(low);y<high;y++){
   const strip=clip(clip(poly,0,1,y),0,-1,-y-1),cuts=[]
   let left=W,right=0
   edge.fill(0)
   for(let i=0,j=strip.length-1;i<strip.length;j=i++){
    const [a,b]=strip[j],[u,v]=strip[i]
    left=Math.min(left,Math.floor(a));right=Math.max(right,Math.ceil(a))
    if((b>y+.5)!==(v>y+.5))cuts.push(a+(u-a)*(y+.5-b)/(v-b))
    if((b===y&&v===y)||(b===y+1&&v===y+1))continue
    edge.fill(1,Math.floor(Math.min(a,u)),Math.floor(Math.max(a,u))+1)
   }
   cuts.sort((a,b)=>a-b)
   let n=0
   for(let x=left;x<right;x++){
    while(n<cuts.length&&cuts[n]<=x+.5)n++
    let upper=.5,lower=.5
    if(edge[x]){
     const square=clip(clip(strip,1,0,x),-1,0,-x-1)
     upper=fraction(clip(square,1,-1,x-y),x,y)
     lower=fraction(clip(square,-1,1,y-x),x,y)
    }else if(!(n%2))continue
    const k=y*W+x,a=ht[k],b=ht[k+1],c=ht[k+W],d=ht[k+W+1]
    // A missing vertex is neither zero height nor a wall at the last slice.
    // Never report a partial area as the area of the whole selection.
    if(upper>1e-12){
     if(!valid(a)||!valid(b)||!valid(d))return null
     total+=upper*Math.sqrt(1+scale*((a-b)**2+(b-d)**2))
    }
    if(lower>1e-12){
     if(!valid(a)||!valid(c)||!valid(d))return null
     total+=lower*Math.sqrt(1+scale*((a-c)**2+(c-d)**2))
    }
   }
  }
  return Math.max(out.projectedArea,total*s*s)
 }
 out.area=surfaceArea()

 function height(x,y){
  const i=Math.min(W-2,Math.max(0,Math.floor(x))),j=Math.min(H-2,Math.max(0,Math.floor(y)))
  const u=x-i,v=y-j,k=j*W+i,a=ht[k],b=ht[k+(u>v?1:W)],d=ht[k+W+1]
  // A point exactly on a grid edge does not need the opposite vertex.
  const wa=1-Math.max(u,v),wb=Math.abs(u-v),wd=Math.min(u,v)
  if((wa>1e-10&&!valid(a))||(wb>1e-10&&!valid(b))||(wd>1e-10&&!valid(d)))return NaN
  return ((wa>1e-10?wa*a:0)+(wb>1e-10?wb*b:0)+(wd>1e-10?wd*d:0))*dz
 }
 function profile(angle){
  const dx=Math.cos(angle),dy=Math.sin(angle),cuts=[]
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
   const [a,b]=poly[j],[u,v]=poly[i]
   const p=(b-cy)*dx-(a-cx)*dy,q=(v-cy)*dx-(u-cx)*dy
   if((p>0)===(q>0))continue
   const t=p/(p-q)
   cuts.push((a-cx+(u-a)*t)*dx+(b-cy+(v-b)*t)*dy)
  }
  // Use only the connected interval containing the polygon centroid.
  cuts.sort((a,b)=>a-b)
  const n=cuts.findIndex(t=>t>0)
  if(n<1||n%2===0)return null
  const start=cuts[n-1],span=cuts[n]-start
  if(span<8)return null
  const steps=Math.min(512,Math.ceil(span)),points=[]
  let mean=0
  for(let i=0;i<=steps;i++){
   const t=start+span*i/steps,z=height(cx+dx*t,cy+dy*t)
   if(!Number.isFinite(z))return null
   points.push([i/steps-.5,z]);mean+=z
  }
  // Fit z = a + b*x + c*(x²+z²) by least squares in physical coordinates
  // normalized by the profile width. A plane is the regular c=0 limit.
  const width=span*s,N=points.length
  mean/=N
  let sr=0,xx=0,xr=0,rr=0,xz=0,rz=0
  for(const p of points){
   const x=p[0],z=(p[1]-mean)/width,r=x*x+z*z
   p[1]=z;p[2]=r
   sr+=r;xx+=x*x;xr+=x*r;rr+=r*r;xz+=x*z;rz+=r*z
  }
  rr-=sr*sr/N
  const det=xx*rr-xr*xr
  if(!(det>0))return null
  const c=(xx*rz-xr*xz)/det,b=(xz-c*xr)/xx,a=-c*sr/N
  const norm=Math.sqrt(1+b*b-4*a*c)
  let err=0
  for(const [x,z,r] of points)err+=(z-a-b*x-c*r)**2
  // Discard non-circular sections and fits that do not span the selection.
  if(!(Math.sqrt(err/N)/norm<=.05)||(Math.abs(b)+Math.abs(c))/norm>1.01)return null
  if(Math.abs(c)/norm<1e-6)return [0,0]
  // Circle centre (-b,1)/(2c), radius norm/(2|c|). Use both fitted
  // endpoints at x=±1/2 so a tilted section does not imply extra bend.
  const asin=t=>Math.asin(Math.max(-1,Math.min(1,t/norm)))
  return [Math.abs(asin(b+c)-asin(b-c)),2*Math.abs(c)/(norm*width)]
 }
 const directions=18
 let angle=0,curvature=0
 for(let i=0;i<directions;i++){
  const fit=profile(i*Math.PI/directions)
  if(fit){angle+=fit[0];curvature+=fit[1];out.profiles++}
 }
 if(out.profiles>=directions/2){
  out.arc=angle/out.profiles
  out.curvature=curvature/out.profiles
 }
 return out
}
