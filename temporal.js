// Look in both directions across the registration. Each member of a pair
// must map preferentially to the same late cell, including the smaller one.
function reversePairs(early,late,tab,m,n,width){
 const top=new Uint32Array(width)
 for(let j=1;j<width;j++){
  let max=0
  for(let i=1;i<=late.length;i++){
   const value=tab[i*width+j]
   if(value>max){max=value;top[j]=i}
   else if(value===max)top[j]=0 // A tie is not a preferred match.
  }
 }
 return late.flatMap((r,i)=>{
  if(!r.best||!r.second||!r.secondOverlap)return []
  const a=r.best,b=r.second,k=i+1,x=tab[k*width+a],y=tab[k*width+b]
  const coverA=x/m[a],coverB=y/m[b],share=(x+y)/n[k]
  if(top[a]!==k||top[b]!==k||Math.min(coverA,coverB)<.48||share<.75||r.secondOverlap<.06)return []
  const growth=r.area/(early[a-1].area+early[b-1].area)
  if(growth<.48||growth>2.6)return []
  return [{a,b,late:r.id,coverA,coverB,share,growth}]
 })
}
function checkTwoToOne(result,cells,im){
 if(result.meta.poor||!result.reverse?.length)return []
 const g=cells[0],{labels}=g
 // Test adjacency on the same triangular lattice as the mesh. Temporal
 // review uses spatial overlap and contact, independent of wall intensity.
 const {W,H}=im,adjacent=new Set(),forward=[2,2*W,2*W+2]
 const key=(a,b)=>a<b?a+'_'+b:b+'_'+a
 for(let y=2;y<H-2;y+=2)for(let x=2;x<W-2;x+=2){
  const j=y*W+x,a=labels[j]
  if(!a)continue
  for(const d of forward){
   const b=labels[j+d]
   if(b&&a!==b)adjacent.add(key(a,b))
  }
 }
 const out=[]
 for(const p of result.reverse){
  const {a,b,late}=p
  if(!adjacent.has(key(a,b)))continue
  const tiny=[a,b].some(id=>g.cells[id-1].flags.includes('偏小'))
  const suspect=tiny&&Math.min(p.coverA,p.coverB)>.8&&p.share>.85
  const reason=suspect?'0 h 有小格且两格高度重合于同一晚期格，优先检查假壁后再合并':
   '优先核对 0 h 假壁，也请排查 24 h 漏分'
  const flag='两格对应一格 · '+reason
  for(const id of [a,b])g.cells[id-1].flags.push(flag)
  cells[1].cells[late-1].flags.push(flag)
  const r=result.late[late-1]
  r.reasons.push('0 h #'+a+' 和 #'+b+' 对应此格，'+reason)
  out.push({...p,reason,suspect})
 }
 return out.sort((a,b)=>Number(b.suspect)-Number(a.suspect)||b.share-a.share)
}
