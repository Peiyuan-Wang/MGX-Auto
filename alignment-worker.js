// A display-only rigid orientation before segmentation. Search on a calibrated,
// tapered, band-passed copy of the fluorescence. Zoom and translation are
// nuisance parameters of this search, never a transform of the source images.
function estimateViewRotation(early,late){
 const size=96,border=22,radius=size*.43
 const extent=Math.min(...[early,late].map(f=>f.s*Math.sqrt(polyArea(f.poly)/Math.PI)))
 const unavailable={angle:0,weak:true,score:0}
 if(!Number.isFinite(extent)||extent<5)return unavailable
 const step=extent/radius
 const mats=[]
 function mat(n=size){const m=new cv.Mat(n,n,cv.CV_32F);mats.push(m);return m}
 function feature(f,pad){
  const {cx,cy}=boundsOf(f.poly),{W,H,signal,s}=f
  const n=size+2*pad,a=mat(n),raw=a.data32F
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
   const u=cx+(x-n/2)*step/s,v=cy+(y-n/2)*step/s
   let sum=0,count=0
   for(let j=Math.round(v-.45*step/s);j<=Math.round(v+.45*step/s);j++)
    for(let i=Math.round(u-.45*step/s);i<=Math.round(u+.45*step/s);i++)
     if(i>=0&&i<W&&j>=0&&j<H){sum+=signal[j*W+i];count++}
   raw[y*n+x]=count?sum/count:0
  }
  const blur=mat(n)
  cv.GaussianBlur(a,a,new cv.Size(0,0),Math.max(.45,.55/step))
  cv.GaussianBlur(a,blur,new cv.Size(0,0),2.3/step)
  const fine=a.data32F,base=blur.data32F
  let total=0
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
   const j=y*n+x,r=Math.hypot(x-n/2,y-n/2)/radius
   const value=(fine[j]-base[j])/(base[j]+24)
   fine[j]=Math.min(1,Math.max(0,(1.1-r)*3))*Math.min(.65,Math.max(-.65,value))
   total+=fine[j]**2
  }
  return total>1?a:null
 }
 try{
  const a=feature(early,border),b=feature(late,0)
  if(!a||!b)return unavailable
  const src=mat(),corr=mat(border*2+1),center=new cv.Point(size/2,size/2)
  let best={score:-1}
  const scores=[]
  function test(angle,scale){
   // In y-down image coordinates this maps late to early counterclockwise.
   // Rotating the early canvas clockwise by the same angle gives the inverse.
   const aff=cv.getRotationMatrix2D(center,angle,scale)
   try{cv.warpAffine(b,src,aff,new cv.Size(size,size))}finally{aff.delete()}
   cv.matchTemplate(a,src,corr,cv.TM_CCOEFF_NORMED)
   const score=cv.minMaxLoc(corr).maxVal
   if(score>best.score)best={angle,scale,score}
   scores.push({angle,score})
  }
  for(let j=0;j<=9;j++)for(let t=-180;t<180;t+=4)test(t,.65+j*.05)
  if(!Number.isFinite(best.angle))return unavailable
  for(const [dt,ds] of [[1,.015],[.25,.005]]){
   const {angle,scale}=best
   for(let i=-3;i<=3;i++)for(let j=-3;j<=3;j++)test(angle+i*dt,scale+j*ds)
  }
  const runner=Math.max(...scores.filter(x=>Math.abs((x.angle-best.angle+540)%360-180)>10).map(x=>x.score))
  const weak=best.score<.21||best.score-runner<.045
  // Repetition or low contrast can make a wrong orientation seem plausible.
  // Leave the original view intact when several angles are equally good.
  return {angle:weak?0:(best.angle+540)%360-180,score:best.score,weak}
 }finally{for(const m of mats)m.delete()}
}
function viewAlignment(frames){
 try{return estimateViewRotation(...frames)}
 catch{return {angle:0,weak:true,score:0}}
}
