// The segmentation is an even-pixel triangular lattice. Flood only exterior
// background, so an enclosed cavity cannot turn its neighbours into rim cells.
// This pass is read-only and uses the same 24 h grid in preview and export.
function exteriorLabels(im,labels){
 const {W,H}=im,dirs=[2,-2,2*W,-2*W,2*W+2,-2*W-2]
 const outside=new Set(),seen=new Uint8Array(W*H),queue=[0]
 seen[0]=1
 for(let i=0;i<queue.length;i++){
  const j=queue[i],x=j%W
  for(const d of dirs){
   const k=j+d
   if(k<0||k>=labels.length||Math.abs(k%W-x)>2||seen[k])continue
   seen[k]=1
   if(labels[k]>0)outside.add(labels[k])
   else queue.push(k)
  }
 }
 return outside
}
