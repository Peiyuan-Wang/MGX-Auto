// Work on the same six-neighbour, two-pixel lattice as the editable mesh.
// A click may only consume a closed, unlabelled pocket. A stroke can define
// a new cell at an open edge. Neither path overwrites an existing label.
function blankPatch(im,labels,first,seen,box,limit){
 const {W,H}=im,dirs=[2,-2,2*W,-2*W,2*W+2,-2*W-2]
 const list=[first]
 let closed=true
 seen[first]=1
 for(let k=0;k<list.length;k++){
  const j=list[k],x=j%W,y=j/W|0
  if(x<=box.x0||x>=box.x1||y<=box.y0||y>=box.y1){closed=false;continue}
  for(const d of dirs){
   const v=j+d
   if(labels[v])continue
   if(seen[v]){
    const a=v%W,b=v/W|0
    if(a<=box.x0||a>=box.x1||b<=box.y0||b>=box.y1)closed=false
    continue
   }
   seen[v]=1;list.push(v)
   if(list.length>limit)return null
  }
 }
 return closed?list:null
}
function patchInfo(im,list){
 let xs=0,ys=0,area=0
 for(const j of list){
  xs+=j%im.W;ys+=j/im.W|0;area+=(im.quality?.[j]||1)*4*im.s*im.s
 }
 return {xs:xs/list.length,ys:ys/list.length,area}
}
function checkVoids(im,seg,poly){
 const {W,H,s}=im,labels=seg.labels,seen=new Uint8Array(labels.length)
 const bounds={x0:Math.max(2,seg.xmin),x1:Math.min(W-3,seg.xmax),y0:Math.max(2,seg.ymin),y1:Math.min(H-3,seg.ymax)}
 const mask=scanPoly(im,poly),pockets=[],{disk}=editLattice(im)
 for(let y=bounds.y0;y<=bounds.y1;y+=2)for(let x=bounds.x0;x<=bounds.x1;x+=2){
  const j=y*W+x
  if(labels[j]||seen[j])continue
  const list=blankPatch(im,labels,j,seen,bounds,Infinity)
  if(!list||list.length<3)continue
  const info=patchInfo(im,list)
  if(!mask[Math.round(info.ys)*W+Math.round(info.xs)]||info.area<Math.max(.65,8*s*s))continue
  const xy=skippedOutline(list,W)
  if(!xy||!disk(list))continue
  const seed=list.reduce((a,j)=>{
   const dst=q=>(q%W-info.xs)**2+((q/W|0)-info.ys)**2
   return dst(j)<dst(a)?j:a
  })
  pockets.push({...info,xy,point:[seed%W,seed/W|0],reason:'封闭空白'})
 }
 return pockets.sort((a,b)=>b.area-a.area)
}
function insertCell(im,labels,points,mask){
 const {W,H,s,quality}=im,{disk,inside}=editLattice(im)
 const check=(v,msg)=>{if(!v)throw Error(msg)}
 check(Array.isArray(points)&&points.length&&points.every(p=>p?.length===2&&p.every(Number.isFinite)),'请点空白处或画出一个细胞。')
 const [x,y]=points[0],click=points.every(([a,b])=>Math.hypot(a-x,b-y)*s<.55)
 let list=[]
 if(click){
  const u=Math.round(x/2)*2,v=Math.round(y/2)*2,j=v*W+u
  check(inside(u,v)&&!labels[j],'请点在未标记的空白内。已有细胞需要分开时，请用「一笔切开」。')
  const b={x0:2,y0:2,x1:W-3,y1:H-3}
  list=blankPatch(im,labels,j,new Uint8Array(labels.length),b,Math.ceil(140/(4*s*s)))
  check(list&&list.length,'这片空白未闭合或连着多个漏格，请沿一个细胞画一圈。')
  check(patchInfo(im,list).area<=140,'空白较大，可能包含多个细胞，请沿一个细胞画一圈。')
 }else{
  check(points.length>=3&&points.length<=3500,'请在一条连续笔迹中画出一个完整细胞。')
  const {x0,y0,x1,y1}=boundsOf(points)
  check(x0>=2&&y0>=2&&x1<W-2&&y1<H-2,'轮廓碰到图像外沿，请重新勾画完整细胞。')
  const contour=scanPoly(im,points)
  for(let y=Math.ceil(y0/2)*2;y<=y1;y+=2)for(let x=Math.ceil(x0/2)*2;x<=x1;x+=2){
   const j=y*W+x
   if(contour[j]&&!labels[j])list.push(j)
  }
 }
 check(list.length>=3,'没有足够的空白，请在漏格处勾画。已有轮廓不会被覆盖。')
 check(!quality||list.every(j=>quality[j]>0),'缺少有效表面，无法添加完整细胞。请检查投影。')
 check(disk(list),'新细胞必须闭合且没有空洞，请沿一格空白的外缘重画。')
 const info=patchInfo(im,list)
 check(mask[Math.round(info.ys)*W+Math.round(info.xs)],'新细胞的中心及完整轮廓须在 SAM 选区内。可返回选区调整范围。')
 check(info.area>=Math.max(.65,8*s*s),'这段笔迹太小，请重新圈出完整细胞。')
 let last=0
 for(const v of labels)if(v>last)last=v
 const out=labels.slice()
 for(const j of list)out[j]=last+1
 return out
}
