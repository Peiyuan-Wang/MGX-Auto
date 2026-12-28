// All interactive coordinates are in raw pixel units, y points downwards.
function polyArea(p){
 let a=0
 for(let i=0,j=p.length-1;i<p.length;j=i++)a+=p[j][0]*p[i][1]-p[i][0]*p[j][1]
 return Math.abs(a)/2
}
function boundsOf(p){
 let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity
 for(let [x,y] of p){x0=Math.min(x,x0);y0=Math.min(y,y0);x1=Math.max(x,x1);y1=Math.max(y,y1)}
 return {x0,x1,y0,y1,cx:(x0+x1)/2,cy:(y0+y1)/2,w:x1-x0,h:y1-y0}
}
function scanPoly({W,H},p){
 const mask=new Uint8Array(W*H),{y0,y1}=boundsOf(p)
 for(let y=Math.max(0,Math.ceil(y0));y<=Math.min(H-1,y1);y++){
  let cuts=[]
  for(let i=0,j=p.length-1;i<p.length;j=i++){
   let [a,b]=p[i],[c,d]=p[j]
   if((b>y)!==(d>y))cuts.push(a+(y-b)*(c-a)/(d-b))
  }
  cuts.sort((a,b)=>a-b)
  for(let i=0;i+1<cuts.length;i+=2)mask.fill(1,y*W+Math.max(0,Math.ceil(cuts[i])),y*W+Math.min(W,Math.ceil(cuts[i+1])))
 }
 return mask
}
function validPoly(p){
 const side=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
 for(let i=0;i<p.length;i++)for(let j=i+2;j<p.length;j++){
  if(!i&&j===p.length-1)continue
  let a=p[i],b=p[(i+1)%p.length],c=p[j],d=p[(j+1)%p.length]
  if(side(a,b,c)*side(a,b,d)<0&&side(c,d,a)*side(c,d,b)<0)return false
 }
 return p.length>2&&polyArea(p)>100
}
