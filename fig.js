// Both daughters receive the same value calculated from the final family.
function heatValue(mode,r,d){
 if(mode.startsWith('size'))return r.area
 if(r.edgeExcluded)return null
 if(mode==='growth')return (r.parent?d.early[r.parent-1]:r)?.rgr??null
 const mother=r.parent&&d.early[r.parent-1]
 if(!mother)return null
 return mode.startsWith('asy')?mother.asy??null:mother.kids.length
}
async function figure(mode,d,ims){
 const growth=mode==='growth',qc=mode==='qc',size=mode.startsWith('size'),merge=mode==='size-merge',asy=mode.startsWith('asy')
 const n=size?1:ims.length,w=qc?1700:1300,h=w+230
 let canvas=new OffscreenCanvas(w*n,h),ctx=canvas.getContext('2d')
 ctx.fillStyle='#06121c';ctx.fillRect(0,0,w*n,h)
 function caption(t,x,y,a=28,color='#f5f9fc',align='left'){
  ctx.fillStyle=color;ctx.font='500 '+a+'px Arial, sans-serif';ctx.textAlign=align;ctx.fillText(t,x,y)
 }
 let top=size?60:mode==='asy'?(Math.max(.01,...d.div.map(r=>r.asy))):.45
 const color=t=>'hsl('+Math.round(238-238*clamp(t,0,1))+',88%,53%)'
 const rates=growth?d.growth.map(r=>r[8]):[]
 const lo=growth&&rates.length?Math.min(...rates):0,hi=growth&&rates.length?Math.max(...rates):0
 const title=growth?'Cell growth rate  (%/h)':qc?'Surface projection  /  cell labels':size?'Cell area  (µm²)':asy?'Daughter area asymmetry':'Number of linked descendants'
 let zoom=merge?Math.min(ims[0].W,ims[0].H)*ims[0].s*.5:Math.max(...ims.map((im,i)=>Math.max(...(i?d.late:d.early).map(r=>Math.max(...r.xy.map(([x,y])=>Math.max(Math.abs(x-im.W/2),Math.abs(y-im.H/2))*im.s))))))+4
 if(qc)for(const im of ims)for(const [x,y] of im.poly)zoom=Math.max(zoom,Math.max(Math.abs(x-im.W/2),Math.abs(y-im.H/2))*im.s+3)
 ctx.lineJoin='round'
 for(let i=0;i<n;i++){
  const im=ims[i],rows=i?d.late:d.early,{W,H,signal,s}=im,k=w/(zoom*2)*s
  const left=i*w,ox=left+w/2-W*k/2,oy=120+w/2-H*k/2
  const visible=growth?rows.filter(r=>r.parent?Number.isFinite(d.early[r.parent-1]?.rgr):!i&&Number.isFinite(r.rgr)):
    i&&!qc?rows.filter(r=>!r.edgeExcluded):rows
  caption(ims.length===1?'SAM':i?'24 h':'0 h',left+48,73,40,'#62e8ce')
  caption((d.layer==='L2'?'L2   /   ':'')+(!i&&!size&&!qc?'Cell outlines':title),left+192,73,37)
  caption(visible.length+' cells',left+w-46,73,30,'#bad2e0','right')
  ctx.save();ctx.beginPath();ctx.rect(left,120,w,w);ctx.clip()
  if(growth){
   // Omit families outside the active growth mode, including their fluorescence.
   if(!visible.length)caption(d.growthMode==='manual'?'No fully confirmed families':'No eligible links',left+w/2,120+w/2,32,'#bad2e0','center')
  }else if(qc||merge||!size){
   let c=new OffscreenCanvas(W,H),a=c.getContext('2d'),pix=a.createImageData(W,H),b=pix.data
   for(let j=0;j<signal.length;j++){
    let v=signal[j]*(qc?.85:.54)
    b[4*j]=merge?0:v;b[4*j+1]=v;b[4*j+2]=merge?.4*v:v;b[4*j+3]=255
   }
   a.putImageData(pix,0,0);ctx.drawImage(c,ox-.5*k,oy-.5*k,W*k,H*k)
  }
  const flagged=new Set((im.alerts||[]).map(a=>a.id))
  for(let r of visible){
   ctx.beginPath()
   for(let [x,y] of r.xy)ctx.lineTo(ox+x*k,oy+y*k)
   ctx.closePath()
   const value=heatValue(mode,r,d)
   let fill=qc||(!i&&!size)?null:value==null?'#616f7b':growth?color(hi>lo?(value*100-lo)/(hi-lo):.5):size||asy?color(value/top):[null,'#2441c4','#ed4354','#ffb935'][Math.min(3,value)]
   if(fill){ctx.globalAlpha=merge?.68:.9;ctx.fillStyle=fill;ctx.fill();ctx.globalAlpha=1}
   ctx.strokeStyle=qc?(flagged.has(r.id)?'#ff4977':i&&(!r.parent||r.reasons.length)?'#ffb540':'#45ffda'):i||size?'#90edf8':'#ff98ae'
   ctx.lineWidth=qc?1.8:1.25;ctx.stroke()
  }
  if(qc)for(let r of rows){
   const x=ox+((W-1)/2+r.center[0]/s)*k,y=oy+((H-1)/2-r.center[1]/s)*k
   const lab=(flagged.has(r.id)?'! ':'')+(i?r.id+' / '+(r.parent||'–'):r.id)
   ctx.font='bold '+(i?14:18)+'px Arial';ctx.textAlign='center';ctx.lineWidth=3;ctx.strokeStyle='#061522';ctx.strokeText(lab,x,y+6);ctx.fillStyle=flagged.has(r.id)?'#ff91b2':'white';ctx.fillText(lab,x,y+6)
  }
  if(qc){
   ctx.beginPath();for(const [x,y] of im.poly)ctx.lineTo(ox+x*k,oy+y*k)
   ctx.closePath();ctx.setLineDash([14,10]);ctx.strokeStyle='#061522';ctx.lineWidth=6;ctx.stroke()
   ctx.strokeStyle='white';ctx.lineWidth=3.5;ctx.stroke()
  }
  ctx.restore()
  const bar=k*10/s
  ctx.fillStyle='#fff';ctx.fillRect(left+w-bar-48,h-49,bar,5)
  caption('10 µm',left+w-bar/2-48,h-62,24,'#fff','center')
 }
 if(growth){
  const label=x=>String(+x.toPrecision(4))
  if(hi>lo){
   for(let j=0;j<540;j++){ctx.fillStyle=color(j/539);ctx.fillRect(64+j,h-79,1,21)}
   for(let j=0;j<=4;j++)caption(label(lo+(hi-lo)*j/4),64+j*135,h-23,21,'white','center')
  }else if(rates.length){
   ctx.fillStyle=color(.5);ctx.fillRect(48,h-78,36,35)
   caption(label(hi)+' %/h',108,h-50,26)
  }
  caption((d.growthMode==='manual'?'Manual':d.provisional?'Auto draft':'All links')+'   /   '+rates.length+' families   /   '+d.hours+' h',665,h-51,24)
  caption('24 h   /   Siblings share the same rate',w+46,h-51,25,'#bad2e0')
 }else if(size||asy){
  for(let i=0;i<540;i++){ctx.fillStyle=color(i/539);ctx.fillRect(48+i,h-79,1,21)}
  for(let i=0;i<=4;i++)caption(+(top*i/4).toFixed(3),48+i*135,h-23,22,'white','center')
  if(asy)caption('Two descendants only',653,h-51,25)
 }else if(qc){
  caption((ims.length===1?'Cell':'0 h')+' label     •     Dashed white = SAM     •     Pink ! = check segmentation',48,h-51)
  if(n>1)caption('24 h label / 0 h parent     •     Amber outlines need review',w+48,h-51,27,'#ffd48a')
 }else{
  for(let [i,t] of ['1','2','3+','No link'].entries()){
   ctx.fillStyle=['#2441c4','#ed4354','#ffb935','#7c828e'][i];ctx.fillRect(48+i*134,h-76,34,34);caption(t,95+i*134,h-49)
  }
 }
 if(n>1&&!qc&&!growth)caption((d.meta.poor?'Weak registration   /   ':'')+(asy?'24 h   /   Gray = no daughter pair':'24 h   /   Siblings share the same color'),w+46,h-51,25,'#bad2e0')
 return canvas.convertToBlob({type:'image/jpeg',quality:.96})
}
