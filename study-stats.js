// One finite observation per independent sample pair. No pooling across
// cells, no replacement of missing values by zero and no outlier exclusion.
const studyStats=(()=>{
 function stars(p){
  if(!Number.isFinite(p)||p<0||p>1)return ''
  return p>.05?'ns':p>.01?'*':p>.001?'**':p>.0001?'***':'****'
 }
 const sum=a=>a.reduce((s,x)=>s+x,0)
 function summarizeSample(values){
  const n=values.length
  if(!n)return {n,mean:null,sd:null,sem:null,min:null,q1:null,median:null,q3:null,max:null,low:null,high:null}
  const x=values.slice().sort((a,b)=>a-b),min=x[0],max=x[n-1]
  const mean=min+sum(x.map(v=>v-min))/n
  const sd=n>1?Math.sqrt(sum(x.map(v=>(v-mean)**2))/(n-1)):null
  // Linear sample quantiles (Excel QUARTILE.INC). Whiskers end at data
  // points inside the 1.5 IQR fences. The scatter includes all observations.
  function quantile(q){
   const h=q*(n-1),i=Math.floor(h)
   return x[i]+(x[Math.ceil(h)]-x[i])*(h-i)
  }
  const q1=quantile(.25),median=quantile(.5),q3=quantile(.75),margin=1.5*(q3-q1)
  const low=x.find(v=>v>=q1-margin),high=x.findLast(v=>v<=q3+margin)
  return {n,mean,sd,sem:n>1?sd/Math.sqrt(n):null,min,q1,median,q3,max,low,high}
 }

 // Student's t two-sided survival via the regularized incomplete beta.
 // Shift the arguments before applying Stirling's expansion.
 function logGamma(x){
  let offset=0
  for(;x<12;x++)offset-=Math.log(x)
  const t=1/(x*x)
  return offset+(x-.5)*Math.log(x)-x+.5*Math.log(2*Math.PI)+
    (1/12+t*(-1/360+t*(1/1260+t*(-1/1680+t/1188))))/x
 }
 function betaFraction(a,b,x){
  const safe=d=>Math.abs(d)<1e-300?1e-300:d
  let c=1,d=1/safe(1-(a+b)*x/(a+1)),f=d
  function step(u){
   d=1/safe(1+u*d)
   c=safe(1+u/c)
   f*=c*d
   return c*d
  }
  for(let m=1;m<=200;m++){
   const k=a+2*m
   step(m*(b-m)*x/((k-1)*k))
   if(Math.abs(step(-(a+m)*(a+b+m)*x/(k*(k+1)))-1)<2e-15)break
  }
  return f
 }
 // F survival. For numerator df = 1 and statistic t², this is the
 // two-sided Student's t probability, including fractional Welch df.
 function fPValue(stat,df1,df2){
  const u=stat*df1/df2,a=df2/2,b=df1/2,x=1/(1+u),y=u/(1+u)
  if(!u)return 1
  if(!Number.isFinite(u))return 0
  const factor=Math.exp(logGamma(a+b)-logGamma(a)-logGamma(b)-a*Math.log1p(u)+b*Math.log(y))
  const p=x<(a+1)/(a+b+2)?factor*betaFraction(a,b,x)/a:1-factor*betaFraction(b,a,y)/b
  return Math.max(0,Math.min(1,p))
 }
 const unavailable=(name,note)=>({name,stat:null,p:null,note})
 const tooFew=name=>unavailable(name,'每组至少需要 2 个有效样本')
 function welchT(a,b){
  const name='Welch t'
  if(a.n<2||b.n<2)return tooFew(name)
  const x=a.sd**2/a.n,y=b.sd**2/b.n,v=x+y
  if(!v)return unavailable(name,'两组方差均为 0，无法估计标准误')
  const df=1/((x/v)**2/(a.n-1)+(y/v)**2/(b.n-1))
  const stat=(a.mean-b.mean)/Math.sqrt(v)
  return {name,stat,p:fPValue(stat*stat,1,df),note:'双侧，df = '+df.toFixed(3)+(!x||!y?'，一组方差为 0':'')}
 }
 function welchAnova(groups){
  const name='Welch ANOVA'
  if(groups.some(g=>g.n<2))return tooFew(name)
  if(groups.some(g=>!g.sd))return unavailable(name,'存在方差为 0 的组，无法计算权重。可查看非参数检验。')
  const w=groups.map(g=>g.n/g.sd**2),total=sum(w)
  const mean=sum(groups.map((g,i)=>w[i]*g.mean))/total
  const c=sum(groups.map((g,i)=>(1-w[i]/total)**2/(g.n-1)))
  const k=groups.length,df1=k-1,df2=(k*k-1)/(3*c)
  const stat=sum(groups.map((g,i)=>w[i]*(g.mean-mean)**2))/(df1*(1+2*(k-2)*c/(k*k-1)))
  return {name,stat,p:fPValue(stat,df1,df2),note:'F，df = '+df1+', '+df2.toFixed(3)}
 }

 // Doubled midranks keep all scores integral, including tied observations.
 function rank(groups){
  const pool=groups.flatMap((a,i)=>a.map(x=>({i,x}))).sort((a,b)=>a.x-b.x)
  const sums=groups.map(()=>0),ranks=[],n=pool.length
  let ties=0
  for(let i=0,j;i<n;i=j){
   j=i+1
   while(j<n&&pool[j].x===pool[i].x)j++
   const size=j-i
   ties+=size**3-size
   for(let k=i;k<j;k++){
    const r=i+1+j
    ranks.push(r)
    sums[pool[k].i]+=r
   }
  }
  return {ranks,sums,n,ties}
 }
 function mannWhitney(a,b){
  const name='Mann–Whitney U'
  if(a.length<2||b.length<2)return tooFew(name)
  const {ranks,sums,n,ties}=rank([a,b])
  if(ties===n**3-n)return unavailable(name,'所有观测值相同，秩无变异')
  const k=Math.min(a.length,b.length),observed=sums[a.length===k?0:1]
  const stat=(sums[0]-a.length*(a.length+1))/2
  // Count subsets of k labelled observations conditional on the pooled
  // values. Equal ranks still occupy distinct slots. Double the smaller
  // inclusive one-sided tail, including for unequal n with ties.
  const ways=Array.from({length:k+1},()=>new Float64Array(2*k*n+1))
  ways[0][0]=1
  // Only update sums reachable with this many sorted observations.
  const prefix=[0]
  for(const r of ranks)prefix.push(prefix.at(-1)+r)
  let seen=0
  for(const r of ranks){
   seen++
   // A smaller subset cannot reach size k even using all unseen ranks.
   const minimum=Math.max(1,k-(n-seen))
   for(let j=Math.min(k,seen);j>=minimum;j--){
    const row=ways[j],prev=ways[j-1]
    const end=prefix[seen]-prefix[seen-j]
    for(let s=r+prefix[j-1];s<=end;s++)row[s]+=prev[s-r]
   }
  }
  let left=0,right=0,total=0
  for(const [s,count] of ways[k].entries()){
   if(s<=observed)left+=count
   if(s>=observed)right+=count
   total+=count
  }
  const p=Math.min(1,2*Math.min(left,right)/total)
  return {name,stat,p,note:'双侧精确置换，取较小单侧 P 的两倍'+(ties?'，并列取平均秩':'')}
 }
 function choose(n,k){
  let c=1
  for(let j=1;j<=Math.min(k,n-k);j++)c=c*(n+1-j)/j
  return Math.round(c)
 }
 // χ² upper tail Q(df/2,H/2). Use the lower gamma series near zero,
 // the continued fraction in the tail to avoid subtractive cancellation.
 function chiSquarePValue(stat,df){
  if(!stat)return 1
  const a=df/2,x=stat/2,factor=Math.exp(a*Math.log(x)-x-logGamma(a))
  if(x<a+1){
   let term=1/a,total=term
   for(let i=1;i<=200;i++){
    term*=x/(a+i)
    total+=term
    if(term<=total*1e-15)break
   }
   return Math.max(0,1-factor*total)
  }
  let b=x+1-a,c=1e300,d=1/b,f=d
  for(let i=1;i<=200;i++){
   const u=i*(a-i)
   b+=2
   d=1/(b+u*d)
   c=b+u/c
   f*=c*d
   if(Math.abs(c*d-1)<2e-15)break
  }
  return factor*f
 }
 function kruskalWallis(groups){
  const name='Kruskal–Wallis'
  if(groups.some(a=>a.length<2))return tooFew(name)
  const sorted=groups.slice().sort((a,b)=>a.length-b.length)
  const {ranks,sums,n,ties}=rank(sorted),correction=1-ties/(n**3-n)
  if(!correction)return unavailable(name,'所有观测值相同，秩无变异')
  const sizes=sorted.map(g=>g.length),df=sizes.length-1
  const centered=sums.map((s,i)=>s-sizes[i]*(n+1))
  const stat=3*sum(centered.map((x,i)=>x*x/sizes[i]))/(n*(n+1)*correction)
  const tied=ties?'，已校正并列秩':''
  let count=1,remaining=n
  for(const size of sizes){
   count*=choose(remaining,size)
   remaining-=size
   if(count>1000000)return {name,stat,p:chiSquarePValue(stat,df),note:'H，χ² 近似，df = '+df+tied+
    (sizes[0]<5?'，小样本请谨慎解读':'')}
  }
  // For small samples exhaust all labelled allocations. Scale the rank
  // scores to integers so equal permutations compare exactly.
  const product=sizes.reduce((a,b)=>a*b,1)
  const score=xs=>sum(xs.map((x,i)=>x*x*(product/sizes[i])))
  const observed=score(centered),xs=sizes.map(()=>0),left=sizes.slice()
  let extreme=0
  function visit(i){
   if(i+left[df]===n){
    xs[df]=-sum(xs.slice(0,df))
    if(score(xs)>=observed)extreme++
    xs[df]=0
    return
   }
   const r=ranks[i]-(n+1)
   for(let j=0;j<=df;j++)if(left[j]){
    left[j]--
    if(j!==df)xs[j]+=r
    visit(i+1)
    if(j!==df)xs[j]-=r
    left[j]++
   }
  }
  visit(0)
  return {name,stat,p:extreme/count,note:'H，精确置换（'+count+' 种分组）'+tied}
 }
 function analyze(arrays,method='parametric'){
  if(!Array.isArray(arrays)||arrays.length>10||arrays.some(a=>!Array.isArray(a)||a.length>50))
   throw Error('最多支持 10 组，每组最多 50 个样本。')
  if(!['parametric','rank'].includes(method))throw Error('无法识别统计检验方法。')
  const groups=arrays.map(a=>a.filter(Number.isFinite)),summaries=groups.map(summarizeSample)
  const ranked=method==='rank',pairs=[]
  const overall=groups.length>=3?(ranked?kruskalWallis(groups):welchAnova(summaries)):null
  for(let i=0;i<groups.length;i++)for(let j=i+1;j<groups.length;j++){
   const result=ranked?mannWhitney(groups[i],groups[j]):welchT(summaries[i],summaries[j])
   pairs.push({i,j,...result,adjusted:null,stars:''})
  }
  // Holm across the planned pairwise contrasts of this one endpoint.
  // Unavailable contrasts count toward family size but have no reported P.
  let previous=0
  const valid=pairs.filter(r=>r.p!==null).sort((a,b)=>a.p-b.p)
  for(const [i,row] of valid.entries()){
   previous=Math.max(previous,Math.min(1,(pairs.length-i)*row.p))
   row.adjusted=previous
   row.stars=stars(previous)
  }
  return {summaries,overall,pairs}
 }
 return {analyze,stars}
})()
