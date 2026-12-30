// Generate SVG with a fixed scientific scale per panel. Jitter is horizontal
// only, so every plotted y coordinate is the original sample statistic.
function studyChart(report,m,opts,color,esc,num){
 const {groups,summaries,pairs,values}=report
 const all=opts.links?pairs.filter(p=>p.stars):[]
 let ref=groups.length>3?groups.findIndex(g=>g.id===opts.linkGroup):-1
 if(ref<0&&all.length>10)ref=all[0].i
 const links=all.filter(p=>ref<0||p.i===ref||p.j===ref).sort((a,b)=>a.j-a.i-(b.j-b.i))
 const bar=opts.plot==='bar',points=values.flat().filter(Number.isFinite)
 if(!points.length)return '<div class="stBlank"><h3>暂无有效观测值</h3><p>'+(m.field==='meanRgr'?'请查看下方各样本的纳入方式。0.12 的已有关系可以补算，未关联的细胞需先指定母细胞。':'当前所选样本没有可计算此指标的记录。')+'</p></div>'
 // Preserve plot height as the number of brackets grows. The parent can
 // change the reference group without changing the full Holm family.
 const left=65,right=left+Math.max(455,groups.length*115),bottom=337+Math.max(0,links.length-3)*26
 const top=28+links.length*26,stride=(right-left)/groups.length,width=right+20,height=bottom+61
 const X=i=>left+stride*(i+.5)
 const limits=points.slice()
 if(bar)for(const s of summaries)if(s.n)limits.push(0,s.mean+(s[opts.err]||0),s.mean-(s[opts.err]||0))
 const lo=Math.min(...limits),hi=Math.max(...limits),pad=Math.max(hi-lo,Math.abs(hi)*.03,.000001)
 const min=lo<0?lo-pad*.06:bar?0:Math.max(0,lo-pad*.12),max=hi+pad*.10
 const raw=(max-min)/5,base=10**Math.floor(Math.log10(raw)),step=[1,2,2.5,5,10].find(v=>v*base>=raw)*base
 const floor=Math.floor(min/step),ceil=Math.ceil(max/step)
 const Y=y=>bottom-(y/step-floor)*(bottom-top)/(ceil-floor)
 const line=(a,b,c,d,col='#385955',w=1.5)=>'<path d="M'+a+' '+b+' L'+c+' '+d+'" stroke="'+col+'" stroke-width="'+w+'"/>'
 const text=(x,y,v,anchor='middle',size=14,bold=500)=>'<text x="'+x+'" y="'+y+'" text-anchor="'+anchor+'" font-size="'+size+'" font-weight="'+bold+'">'+esc(v)+'</text>'
 const wide=groups.length>3
 let svg='<svg viewBox="0 0 '+width+' '+height+'" '+(wide?'style="min-width:'+width+'px;max-height:none" ':'')+'role="group" aria-label="'+esc(studyModel.label(m))+'" fill="#355952">'
 for(let i=floor;i<=ceil;i++){
  const v=+(i*step).toPrecision(8),y=Y(v)
  svg+=line(left,y,right,y,i?'#dfebe7':'#9db7b1',1)+text(left-10,y+5,+v.toPrecision(6),'end',13)
 }
 for(const [i,s] of summaries.entries()){
  const x=X(i),g=groups[i],c=color(g.id),w=Math.min(39,stride*.24)
  const short=Array.from(g.name)
  const fit=Math.min(9,Math.floor((stride-8)/15))
  svg+='<g><title>'+esc(g.name)+'</title>'+text(x,bottom+25,short.length>fit?short.slice(0,fit-1).join('')+'…':g.name,'middle',15,600)+text(x,bottom+47,'n = '+s.n,'middle',13)+'</g>'
  if(!s.n)continue
  const rect=(a,b)=>'<rect x="'+(x-w)+'" y="'+Y(b)+'" width="'+w*2+'" height="'+Math.max(.6,Y(a)-Y(b))+'" fill="'+c+'" fill-opacity=".17" stroke="'+c+'" stroke-width="2"/>'
  const cap=a=>line(x-15,Y(a),x+15,Y(a),c,2)
  if(bar){
   svg+=rect(Math.min(0,s.mean),Math.max(0,s.mean))
   if(s[opts.err]!=null){
    const a=s.mean-s[opts.err],b=s.mean+s[opts.err]
    svg+=line(x,Y(a),x,Y(b),c,2)+cap(a)+cap(b)
   }
  }else{
   svg+=line(x,Y(s.low),x,Y(s.q1),c)+line(x,Y(s.q3),x,Y(s.high),c)+cap(s.low)+cap(s.high)
   svg+=rect(s.q1,s.q3)+line(x-w,Y(s.median),x+w,Y(s.median),c,3)
  }
  const placed=[]
  for(const [k,v] of values[i].entries()){
   if(!Number.isFinite(v))continue
   const y=Y(v),r=4.9
   if(!opts.scatter){
    if(!bar&&(v<s.low||v>s.high))svg+='<circle cx="'+x+'" cy="'+y+'" r="4" fill="none" stroke="'+c+'"/>'
    continue
   }
   let offset=0
   for(let j=0;j<11;j++){
    offset=(j%2?-1:1)*Math.ceil(j/2)*10
    if(placed.every(([u,z])=>Math.hypot(u-offset,z-y)>10))break
    if(j===10)offset=((k*0.61803398875)%1-.5)*100
   }
   placed.push([offset,y])
   const s=g.samples[k],tip=esc(g.name+' · '+s.name+'　'+num(v)+' '+m.unit)
   svg+='<circle role="button" tabindex="0" aria-label="'+tip+'" data-detail="'+s.id+'" cx="'+(x+offset)+'" cy="'+y+'" r="'+r+'" stroke="#fff" stroke-width="1.3" fill="'+c+'" fill-opacity=".91"><title>'+tip+'</title></circle>'
  }
 }
 for(const [n,p] of links.entries()){
  const y=top-13-n*26,a=X(p.i),b=X(p.j)
  svg+='<path fill="none" stroke="#3f5d58" stroke-width="1.4" d="M'+a+' '+(y+6)+'v-6H'+b+'v6"/>'+text((a+b)/2,y-4,p.stars,'middle',15,650)
 }
 svg+='</svg>'
 const hint=links.length<all.length?'<p class="stNote">仅显示与「'+esc(groups[ref].name)+'」的比较连线，可切换参照组。完整结果见组间检验。</p>':''
 return (wide?'<div style="overflow-x:auto">'+svg+'</div>':svg)+hint
}
