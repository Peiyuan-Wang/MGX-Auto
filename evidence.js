// All model-visible images and candidate identifiers are generated locally.
// Metadata, paths, uploaded filenames, full label rasters and op stay on-device.
const reviewEvidence=(()=>{
 const stats=new WeakMap(),n=x=>Number.isFinite(x)?+x.toFixed(2):null
 const median=a=>a.length?a.slice().sort((a,b)=>a-b)[(a.length-1)>>1]:0
 const ratio=x=>x==null?'未知':n(x*100)+'%'
 const byId=(i,id)=>scene.cells[i].cells[id-1]
 const center=(f,c)=>[(f.W-1)/2+c.center[0]/f.s,(f.H-1)/2-c.center[1]/f.s]
 function edgeDistance([x,y],poly){
  let best=Infinity
  for(let j=0;j<poly.length;j++){
   const [a,b]=poly[j],[u,v]=poly[(j+1)%poly.length],dx=u-a,dy=v-b
   const t=clip(((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy||1),0,1)
   best=Math.min(best,Math.hypot(x-a-dx*t,y-b-dy*t))
  }
  return best
 }
 // Evaluate wall signal on the same lattice as correct(). Retain summary
 // values only. Recomputing after a label edit cannot reuse stale IDs.
 function metrics(i){
  const g=scene.cells[i],f=frames[i],{W,H,s,signal}=f
  if(stats.has(g))return stats.get(g)
  const labels=g.labels,dirs=[2,-2,2*W,-2*W,2*W+2,-2*W-2]
  const middle=median(g.cells.map(c=>c.area)),map=new Map()
  for(const c of g.cells){
   const xy=center(f,c),box=boundsOf(c.xy),rim=[],inner=[],shared=new Map()
   let pick=null,dist=Infinity,noise=0,total=0
   for(let y=Math.max(2,2*Math.floor(box.y0/2));y<=Math.min(H-3,box.y1+2);y+=2)
   for(let x=Math.max(2,2*Math.floor(box.x0/2));x<=Math.min(W-3,box.x1+2);x+=2){
    const j=y*W+x
    if(labels[j]!==c.id)continue
    let border=false,d=(xy[0]-x)**2+(xy[1]-y)**2
    if(d<dist){pick=[x,y];dist=d}
    if(f.removed?.[j])noise++
    total++
    for(let step of dirs){
     const id=labels[j+step]
     if(id===c.id)continue
     border=true
     const val=signal[j+step/2]
     rim.push(val)
     if(!id)continue
     if(!shared.has(id))shared.set(id,[])
     shared.get(id).push(val)
    }
    if(!border)inner.push(signal[j])
   }
   let floor=median(inner),wall=median(rim),span=wall-floor
   const neighbors=[...shared].map(([id,a])=>({id,points:a.length,level:median(a),support:n((median(a)-floor)/Math.max(20,span))})).sort((a,b)=>a.support-b.support)
   const edge=n(edgeDistance(xy,f.poly)*s),alerts=[...(c.flags||[])]
   if(edge<2.7)alerts.push('近选区边界')
   if(noise)alerts.push('自动修复区')
   if(c.area<middle*.42||c.area>middle*2.1)alerts.push('面积异常')
   if(span<30||neighbors.some(t=>t.points>=6&&t.support<.27))alerts.push('弱壁')
   map.set(c.id,{pick,neighbors,edge,floor,wall,noise:n(noise/(total||1)),alerts})
  }
  stats.set(g,map)
  return map
 }
 function group(i,cell,families){
  if(phase!=='cells'||!scene?.cells[i]?.cells[cell-1])return null
  const paired=frames.length===2&&!scene.dirty
  const mother=paired?(i?parentOf(cell):cell):null
  const kids=paired&&mother?families.get(mother)||[]:i?[cell]:[]
  const early=i?mother:cell
  const id=paired?(mother?'family_'+mother:'late_'+cell):'cell_'+i+'_'+cell
  const title=paired?(mother?'0 h #'+mother+' → '+(kids.length?kids.map(k=>'#'+k).join('、'):'无关联后代'):'24 h #'+cell+' · 未关联'):tname(i)+' #'+cell
  const stage=paired&&kids.length?'lineage':'segmentation'
  return {id,title,i,cell,early,kids,stage}
 }
 function target(i,cell){return group(i,cell,familyMap())}
 function queue(){
  if(phase==='sam')return frames.flatMap(({i})=>['sam','noise'].map(stage=>({id:stage+'_'+i,i,stage,title:tname(i)+(stage==='sam'?' · SAM 边界与层序':' · 表面去噪')})))
  if(!scene)return []
  const families=familyMap(),seen=new Set(),result=[],regular=[]
  const paired=frames.length===2&&!scene.dirty
  for(let i=0;i<frames.length;i++){
   const g=scene.cells[i]
   for(const c of g.cells){
    const item=group(i,c.id,families)
    if(seen.has(item.id))continue
    seen.add(item.id)
    const {early,kids}=item,reasons=new Set()
    const list=[...(early?[[0,early]]:[]),...kids.map(k=>[1,k])]
    for(const [j,id] of list)for(const m of metrics(j).get(id).alerts)reasons.add(m)
    if(paired){
     if(!early)reasons.add('未关联')
     if(!kids.length)reasons.add('未见后代')
     for(const k of kids)if(!Object.hasOwn(scene.overrides,k))for(const r of scene.links[k-1].reasons)reasons.add(r)
     if(kids.length>2)reasons.add('多后代')
     if(kids.length===2){
      reasons.add('双后代')
      const shared=metrics(1).get(kids[0]).neighbors.find(m=>m.id===kids[1])
      if(!shared||shared.points<4)reasons.add('缺少共边')
      else if(shared.support<.5)reasons.add('共边偏弱')
     }
    }
    item.priority=kids.length>2?0:kids.length===2?(reasons.size>1?1:2):reasons.has('未关联')?3:4
    if(reasons.size){
     item.title+=' · '+[...reasons].sort((a,b)=>Number(/后代$/.test(b))-Number(/后代$/.test(a))).slice(0,3).join('、')
     result.push(item)
    }else regular.push(item)
   }
   for(const [j,d] of gapList(g).entries()){
    result.push({id:'gap_'+i+'_'+j,i,gap:j,stage:'segmentation',priority:4,title:tname(i)+' · 疑似漏格 '+(j+1)+'（'+d.reason+'）'})
   }
  }
  // A fixed stratified sample is reproducible across reopening the same input.
  const count=Math.min(regular.length,Math.max(4,Math.ceil(regular.length/10)))
  for(let j=0;j<count;j++){
   const item=regular[Math.floor((j+.5)*regular.length/count)]
   result.push({...item,priority:5,title:item.title+' · 无警报抽查'})
  }
  return result.sort((a,b)=>a.priority-b.priority)
 }
 function canvas(w,h){
  const c=document.createElement('canvas')
  c.width=Math.max(1,Math.round(w));c.height=Math.max(1,Math.round(h))
  return c.getContext('2d')
 }
 function gray(w,h,p,mask=false){
  const a=canvas(w,h),pix=a.createImageData(w,h),b=pix.data
  for(let j=0;j<p.length;j++){
   b[4*j]=mask?255:p[j];b[4*j+1]=mask?130:p[j];b[4*j+2]=mask?8:p[j];b[4*j+3]=mask?p[j]*185:255
  }
  a.putImageData(pix,0,0)
  return a.canvas
 }
 function line(a,p,color,weight,z=1,close=true){
  path(a,p,close);a.lineWidth=weight/z;a.strokeStyle=color;a.stroke()
 }
 function areaBox(f,points,pad=5){
  const b=boundsOf(points),width=Math.max(b.w+2*pad/f.s,b.h+2*pad/f.s,18/f.s)
  const w=Math.min(f.W,width),h=Math.min(f.H,width)
  return {x:clip(b.cx-w/2,0,f.W-w),y:clip(b.cy-h/2,0,f.H-h),w,h}
 }
 function view(f,{x=0,y=0,w=f.W,h=f.H}={},size=432,img=f.img){
  const z=size/Math.max(w,h),a=canvas(w*z,h*z)
  a.setTransform(z,0,0,z,-x*z,-y*z)
  a.drawImage(img,-.5,-.5);a.lineJoin='round'
  return {a,z,f,x,y,w,h}
 }
 function packet(){
  const images=[],candidates=[],notes=[]
  function add(id,caption,v){
   const {a,z,f}=v
   if(f){
    let units=10
    while(units/f.s*z>a.canvas.width*.28)units/=2
    a.setTransform(1,0,0,1,0,0)
    const end=units/f.s*z+10,Y=a.canvas.height-10
    a.fillStyle='#051216cc';a.fillRect(3,Y-20,end+5,28)
    a.fillStyle='#fff';a.fillRect(10,Y-2,end-10,3)
    a.textAlign='left';a.textBaseline='alphabetic';a.font='bold 12px Arial';a.fillText(units+' µm',10,Y-6)
   }
   images.push({id,caption,data:a.canvas.toDataURL('image/jpeg',.94)})
   // Avoid holding canvas backing stores while queueing multiple regions.
   a.canvas.width=1;a.canvas.height=1
  }
  return {images,candidates,notes,add}
 }
 function sections(f,e,p){
  const visible=e.slices,heights=visible.map(s=>clip(Math.round(640*e.L*e.dz/(s.width*f.s)),100,270))
  const a=canvas(640,heights.reduce((s,h)=>s+h+3,0))
  let y=0
  for(const [j,b] of visible.entries()){
   let h=heights[j],z=640/b.width,sz=h/e.L
   const img=gray(b.width,e.L,b.gray)
   a.setTransform(z,0,0,sz,0,y);a.drawImage(img,0,0);a.setTransform(1,0,0,1,0,0)
   a.beginPath()
   let last=-2
   for(const [u,w] of b.surface){
    if(last===u-1)a.lineTo((u+.5)*z,y+(w+.5)*sz)
    else a.moveTo((u+.5)*z,y+(w+.5)*sz)
    last=u
   }
   a.lineWidth=1.25;a.strokeStyle='#5efbe7';a.stroke()
   a.fillStyle='white';a.font='bold 13px Arial';a.fillText(b.axis+' @ '+b.line,8,y+16)
   y+=h+3
   img.width=1
  }
  p.add('slices','中央 XZ、中央 YZ 和'+(e.peak<0?'外围':'自动修复点')+' XZ。上方为当前表面侧，青线为网格估计。切面按原始强度显示，Z 显示比例可能拉伸。',{a})
 }
 async function surface(item,p){
  const {i,stage}=item,f=frames[i],{W,H,s,poly}=f,{notes,add,candidates}=p
  if(f.applied!==noiseKey(f))throw Error('请先更新投影，再请 Agent 查看。')
  const e=await request('evidence',{i})
  const b=boundsOf(poly)
  notes.push(tname(i)+'。XY '+n(s*1000)+' nm/像素，Z '+n(e.dz*1000)+' nm/层，共 '+e.L+' 层。文件原序中央从首、末两侧至初见信号中位数 '+e.first+'、'+e.last+' 层。当前'+(f.reverse?'倒序':'正序')+'，请检查表面侧，有疑问交给人核实。')
  if(f.orientation)notes.push('首端/末端表面评分 '+n(f.orientation.topScore)+' / '+n(f.orientation.bottomScore)+'。'+(f.orientation.warning||''))
  notes.push('SAM 为茎尖分生组织，只保留整条轮廓都在选区内的细胞。当前等效半径 '+n(Math.sqrt(polyArea(poly)/Math.PI)*s)+' µm。请注意邻近原基、过渡区和两期范围。自动去噪'+(e.enabled?'开':'关')+'，手绘修复 '+f.paint.length+' 笔。')
  notes.push(profileSummary(f))
  if(f.surfaceInfo)notes.push('局部信噪比自适应，阈值倍数 '+f.thresholdScale+'。'+thresholdSummary(f.surfaceInfo)+'。覆盖率仅辅助定位缺信号区域。'+(f.surfaceInfo.warning||''))
  const gaps=inferredFlags(f)
  if(gaps?.some(Boolean))notes.push('橙色点附近直接谷底证据较少，边界主要由参考半径推算。当前最大连续缺乏可靠谷底的角度为 '+f.domeInfo.largestGapDeg+'°。')
  add('field',tname(i)+' 无标注主投影 2–4 µm',view(f,{},672))
  let v=view(f,{},640)
  line(v.a,poly,'#23ffe0',2,v.z)
  if(gaps)for(let k=0;k<poly.length;k++)if(gaps[k])spot(v.a,poly[k],3/v.z,'#ffac3c','#623018')
  add('current','当前 SAM 边界（青）',v)
  const height=gray(W,H,e.height)
  v=view(f,{},480,height);line(v.a,poly,'#23ffe0',1.6,v.z)
  add('height','估计高度图，越亮越接近表面侧，青线为当前 SAM。',v)
  height.width=1
  sections(f,e,p)
  if(stage==='sam'){
   const other=frames[1-i]
   if(other&&other.applied===noiseKey(other)){
    const ref=view(other,{},512)
    line(ref.a,other.poly,'#23ffe0',2,ref.z)
    add('other',tname(other.i)+' 当前选区，仅辅助核对解剖口径。两图未配准。',ref)
   }
   const step=Math.sqrt(polyArea(poly)/Math.PI)*.12
   for(const [id,label,a,dx,dy] of [
    ['smaller','收缩 10%',.9,0,0],['larger','扩大 10%',1.1,0,0],
    ['left','向左平移',1,-step,0],['right','向右平移',1,step,0],
    ['up','向上平移',1,0,-step],['down','向下平移',1,0,step]
   ]){
    const alt=poly.map(([x,y])=>limitPoint(f,[b.cx+(x-b.cx)*a+dx,b.cy+(y-b.cy)*a+dy]))
    if(!validPoly(alt)||alt.some(([x,y])=>x<=2||y<=2||x>=W-3||y>=H-3))continue
    const preview_id='sam_'+id,labelText=label+(a===1?' '+n(step*s)+' µm':'')
    const pic=view(f,{},480)
    line(pic.a,poly,'#23ffe0',1.3,pic.z);line(pic.a,alt,'#ffc444',2,pic.z)
    add(preview_id,labelText+'。黄色候选与青色原线。',pic)
    candidates.push({id,label:labelText,preview_id,op:{type:'poly',i,poly:alt}})
   }
  }else{
   const mask=gray(W,H,e.auto,true)
   v=view(f,{},560)
   v.a.drawImage(mask,-.5,-.5)
   for(const b of f.paint)paint(v.a,b.path,b.r,'#ff4b95a0')
   line(v.a,poly,'#23ffe0',1.5,v.z)
   add('repairs','橙色为自动修复候选，粉色为手绘标记。',v)
   mask.width=1
   if(e.alternative&&e.peak>=0){
    const x=e.peak%W,y=Math.floor(e.peak/W)
    const local=e.local&&(scanPoly(f,poly)[e.peak]||edgeDistance([x,y],poly)*s<=4)?e.local:null
    const img=gray(W,H,e.alternative)
    const box=areaBox(f,[[x,y]],12)
    if(local){
     const {region,active}=local,localOn=active?!e.enabled:e.enabled
     const patch=gray(W,H,local.signal),regionMask=new Uint8Array(W*H)
     for(const j of region)regionMask[j]=1
     const overlay=gray(W,H,regionMask,true)
     const marked=view(f,box,440)
     marked.a.drawImage(overlay,-.5,-.5)
     line(marked.a,poly,'#23ffe0',1.5,marked.z)
     add('local_mask','橙色为本次局部开关的实际连通区域，青线为 SAM 边缘。',marked)
     add('before','当前局部，目标区域的自动修复'+(localOn?'已开':'已关')+'。',view(f,box,440))
     add('after','仅'+(localOn?'关闭':'开启')+'该橙色区域的自动修复后重算，其余区域与手绘设置不变。',view(f,box,440,patch))
     notes.push('局部开关仅影响标记的连通掩膜，面积 '+n(region.length*s*s)+' µm²，位置 ('+x+', '+y+') 像素。before 是当前设置，after 为只切换这一个区域的实际投影。手绘掩膜始终保留。')
     candidates.push({id:'toggle_local',label:'仅'+(localOn?'关闭':'开启')+'标记区域的自动去噪',preview_id:'after',
      op:{type:'noise',i,denoise:f.denoise,paint:f.paint,localNoise:active?null:{x,y}}})
     overlay.width=1;patch.width=1
    }else{
     add('before','当前设置下的代表性局部。',view(f,box,440))
     add('after','全幅切换自动去噪后的同一局部。',view(f,box,440,img))
     notes.push('当前 SAM 附近未找到可独立切换的突出点。局部对照取自全幅切换，不代表已在测量区内发现噪声。')
    }
    if(e.alternative.some((v,k)=>v!==f.signal[k])){
     const alt=view(f,{},560,img)
     line(alt.a,poly,'#23ffe0',1.4,alt.z)
     add('toggle','全幅切换并清除局部例外后的投影。应逐一核对修复位置。',alt)
     notes.push('整幅开关作用于所有候选区，取消局部例外。只改变表面估计，原始强度不变。')
     candidates.push({id:'toggle_auto',label:(e.enabled?'关闭':'开启')+'整幅自动去噪，保留手绘',preview_id:'toggle',
      op:{type:'noise',i,denoise:!e.enabled,paint:f.paint,localNoise:null}})
    }
    img.width=1
   }else notes.push('未检出符合自动修复条件的突出亮点。若仍怀疑有噪声，请指出具体位置并转人工。')
  }
 }
 function drawCells(f,box,ids,extra=[],preview=null){
  const pic=view(f,box),{a,z}=pic
  line(a,f.poly,'#ff70cc',1.6,z)
  const visible=pts=>{
   const b=boundsOf(pts)
   return b.x1>=box.x&&b.y1>=box.y&&b.x0<=box.x+box.w&&b.y0<=box.y+box.h
  }
  for(const c of scene.cells[f.i].cells){
   if(preview?.ids.includes(c.id)||!visible(c.xy))continue
   const focus=ids.includes(c.id),alt=extra.includes(c.id)
   line(a,c.xy,focus?'#ffe748':alt?'#ff9049':'#43dfd9a8',focus||alt?2:1,z)
   if(!focus&&!alt)continue
   const [x,y]=center(f,c)
   a.font='bold '+17/z+'px Arial';a.textAlign='center';a.textBaseline='middle'
   a.lineWidth=3/z;a.strokeStyle='#081414';a.strokeText(c.id,x,y)
   a.fillStyle=focus?'#fff880':'#ffab69';a.fillText(c.id,x,y)
  }
  if(preview)for(const r of preview.rows)line(a,r.xy,'#88ff60',2.2,z)
  return pic
 }
 function aligned(early,kids,p){
  const paths=[[0,early],...kids.map(id=>[1,id])].map(([i,id])=>byId(i,id).aligned)
  if(paths.some(x=>!x))return
  const b=boundsOf(paths.flat()),a=canvas(380,380),z=235/Math.max(1,b.w,b.h)
  a.fillStyle='#111827';a.fillRect(0,0,380,380)
  a.setTransform(z,0,0,-z,190-b.cx*z,190+b.cy*z)
  for(const [i,g] of scene.cells.entries()){
   const color=i?'#ffd33f':'#4eeedf'
   for(const c of g.cells){
    const u=boundsOf(c.aligned)
    if(Math.abs(u.cx-b.cx)*z>260||Math.abs(u.cy-b.cy)*z>260)continue
    const focus=i?kids.includes(c.id):early===c.id
    line(a,c.aligned,color+(focus?'ff':'60'),focus?2.3:1,z)
   }
  }
  p.add('registered','配准后局部轮廓。青色 0 h，黄色 24 h，亮线为目标。已校正倾斜与局部形变，用于比较位置。',{a})
 }
 // Guard both endpoints of an accepted link, even after a retrack. A
 // resegmentation may alter neighbors, so previews also check all affected IDs.
 function protectedIds(i,state=scene){
  const set=new Set(state.locked?.[i]||[])
  for(const values of [state.overrides,state.agentLinks]){
   for(const [key,parent] of Object.entries(values||{})){
    if(i)set.add(+key)
    else if(parent)set.add(parent)
   }
  }
  return set
 }
 function links(p,kids,earlyIds){
  const locked=[protectedIds(0),protectedIds(1)]
  for(const id of kids){
   const r=scene.links[id-1]
   if(!r)continue
   const parent=parentOf(id)
   const source=Object.hasOwn(scene.overrides,id)?'人工':Object.hasOwn(scene.agentLinks||{},id)?'已采纳 Agent':'自动'
   p.notes.push('24 h #'+id+' 当前母格 '+(parent?'#'+parent:'无')+'（'+source+'）。按配准后晚期面积计算，第一候选 '+(r.best?'#'+r.best+' '+ratio(r.overlap):'无')+'，次选 '+(r.second?'#'+r.second+' '+ratio(r.secondOverlap):'无')+(r.second?'，差 '+ratio(r.overlap-r.secondOverlap):'')+'。第一候选被此格覆盖 '+ratio(r.bestCover)+'。自动规则 '+(r.reasons.join('、')||'无预警')+'。')
   if(scene.dirty||scene.meta?.poor||locked[1].has(id)||locked[0].has(parent))continue
   function propose(key,to,label){
    if(p.candidates.length>=22)return
    p.candidates.push({id:key,label,op:{type:'links',values:{[id]:to}}})
   }
   if(parent)propose('unlink_'+id,null,'解除 24 h #'+id+' 与 0 h #'+parent+' 的关联')
   for(const [to,overlap] of [[r.best,r.overlap],[r.second,r.secondOverlap]]){
    if(!to||to===parent||!earlyIds.includes(to)||locked[0].has(to)||overlap<.08)continue
    propose('link_'+id+'_'+to,to,'将 24 h #'+id+' 关联至 0 h #'+to)
   }
  }
 }
 async function previews(i,ids,box,extra,p,dropped){
  const f=frames[i],g=scene.cells[i],locked=protectedIds(i),actions=[],m=metrics(i)
  if(dropped)actions.push({mode:'insert',points:dropped.reason==='封闭空白'?[dropped.point]:dropped.xy,label:'补回疑似漏格'})
  else{
   const pairs=new Set()
   for(const id of ids){
    if(locked.has(id))continue
    const t=m.get(id)
    if(!t.pick)continue
    const shared=t.neighbors.filter(v=>ids.includes(v.id))
    const other=t.neighbors.find(v=>v.points>=6&&v.support<.7&&!locked.has(v.id))
    if(!shared.length&&other)shared.push(other)
    for(const v of shared){
     const key=[id,v.id].sort((a,b)=>a-b).join('_')
     if(pairs.has(key)||!m.get(v.id)?.pick||locked.has(v.id))continue
     pairs.add(key)
     actions.push({mode:'merge',points:[t.pick,m.get(v.id).pick],label:'合并 #'+id+' 与 #'+v.id})
    }
    actions.push({mode:'auto',points:[t.pick],label:'重分割 #'+id})
   }
  }
  if(!actions.length||p.images.length>=12)return
  const chosen=actions.slice(0,Math.min(4,12-p.images.length))
  const results=await request('previews',{i,labels:g.labels,poly:f.poly,actions:chosen,locked:[...locked],gaps:scene.protectedGaps[i]})
  const seen=new Set()
  for(const preview of results){
   const {index,rows,ids:changed}=preview
   const {mode,points,label}=chosen[index]
   if(!rows.length||changed.some(id=>locked.has(id)))continue
   if(mode==='insert'&&changed.some(id=>id<=g.cells.length))continue
   // Do not offer a change if the affected contours would be clipped, or
   // when the correction operator produced the same geometry twice.
   const outlines=rows.map(c=>c.xy).concat(changed.filter(id=>id<=g.cells.length).map(id=>byId(i,id).xy))
   const b=boundsOf(outlines.flat())
   if(b.x0<box.x||b.y0<box.y||b.x1>box.x+box.w||b.y1>box.y+box.h)continue
   const fingerprint=JSON.stringify(rows.map(r=>r.xy))
   if(seen.has(fingerprint))continue
   seen.add(fingerprint)
   const delta=rows.length-changed.filter(id=>id<=g.cells.length).length
   const id=(mode==='insert'?'add':mode)+'_'+i+'_'+index,preview_id='preview_'+id
   const text=tname(i)+' '+label+'（'+(delta>0?'增加 '+delta+' 格':delta<0?'减少 '+(-delta)+' 格':'调整边界')+'）'
   p.add(preview_id,text+'。绿色为实际重算轮廓，影响原格 '+(changed.filter(x=>x<=g.cells.length).join('、')||'无')+'。',drawCells(f,box,ids,extra,preview))
   p.candidates.push({id,label:text,preview_id,op:{type:'edit',i,mode,points}})
  }
 }
 async function cells(item,p){
  const {i,cell}=item,{notes,add}=p
  const gap=item.gap==null?null:gapList(scene.cells[i])[item.gap]
  const current=gap?{early:null,kids:[]}:target(i,cell)
  if(!current||!gap&&current.id!==item.id)throw Error('分割或关联已变，请刷新复核队列。')
  const {early,kids}=current
  const shown=kids.slice(0,6)
  if(i&&cell&&!shown.includes(cell))shown[shown.length-1]=cell
  const ids=[early?[early]:[],[...shown]],extra=[[],[]]
  const mismatch=!scene.dirty&&!gap&&scene.conflicts?.find(r=>i?r.late===cell:r.a===cell||r.b===cell)
  if(mismatch){
   const {a,b,late,coverA,coverB,reason}=mismatch
   for(const id of [a,b])if(!ids[0].includes(id))ids[0].push(id)
   if(!ids[1].includes(late))ids[1].push(late)
   notes.push('跨期核查中，0 h #'+a+'、#'+b+' 分别有 '+ratio(coverA)+'、'+ratio(coverB)+' 落入 24 h #'+late+'。'+reason+'。请对照两期原始投影。')
  }
  if(!scene.dirty)for(const id of shown){
   const r=scene.links[id-1]
   if(!r)continue
   for(const [id,overlap] of [[r.best,r.overlap],[r.second,r.secondOverlap]])if(id&&overlap>=.08&&!ids[0].includes(id)&&!extra[0].includes(id)&&extra[0].length<4)extra[0].push(id)
  }
  const boxes=[]
  notes.push('先看两期 2–4 µm 主投影及共边有无连续亮壁，再评估分割和关联。轮廓图黄色为目标，青色为邻格，橙色为其他可能母格，粉色为 SAM 边界。相邻格共边偏暗、面积异常等仅供复核，不能单独证明错分。')
  if(scene.dirty)notes.push('分割已变更，尚未重算追踪，本次只审单帧。')
  if(scene.meta?.poor)notes.push('全局配准弱或失败，暂不建议亲子修改。')
  if(kids.length>shown.length)notes.push('本组 '+kids.length+' 个后代，超过局部视图容量，仅展示前 '+shown.length+' 个，请人工核对整组。')
  for(let j=0;j<frames.length;j++){
   const f=frames[j],g=gap&&i===j?gap:null,visible=[...ids[j],...extra[j]]
   if(!visible.length&&!g)continue
   const points=g?g.xy:visible.flatMap(id=>byId(j,id).xy)
   const box=boxes[j]=areaBox(f,points,6.5)
   notes.push(tname(j)+' 视野 '+n(box.w*f.s)+' × '+n(box.h*f.s)+' µm。')
   for(const id of ids[j]){
    const t=metrics(j).get(id)
    notes.push(tname(j)+' #'+id+' 面积 '+n(byId(j,id).area)+' µm²，距 SAM 边缘 '+t.edge+' µm，胞内/边界灰度中位数 '+t.floor+'/'+t.wall+'，自动修复占比 '+ratio(t.noise)+'。'+t.alerts.join('、'))
    for(const h of t.neighbors)if(h.id>id&&ids[j].includes(h.id))notes.push('#'+id+' 与 #'+h.id+' 共边灰度中位数 '+h.level+'，采样 '+h.points+' 点。')
   }
   add('raw_'+j,tname(j)+' 局部无标注投影',view(f,box))
   const pic=drawCells(f,box,ids[j],extra[j])
   if(g){
    line(pic.a,g.xy,'#ffca45',2,pic.z)
    notes.push('黄色轮廓为未纳入的候选，估计面积 '+n(g.area)+' µm²，筛除理由为'+g.reason+'。')
   }
   add('labels_'+j,tname(j)+(g?' 黄色为被筛掉的范围':' 当前分割与邻格'),pic)
  }
  if(early&&shown.length&&!scene.dirty){
   aligned(early,shown,p)
   const total=kids.reduce((sum,k)=>sum+byId(1,k).area,0)
   const original=kids.every(k=>scene.links[k-1]?.parent===early)&&scene.links.filter(r=>r.parent===early).length===kids.length
   notes.push('0 h #'+early+' 当前有 '+kids.length+' 个关联后代，后代总面积 '+n(total)+' µm²，总面积/母面积 '+n(total/byId(0,early).area)+'。'+(original?'母区覆盖 '+ratio(scene.links[kids[0]-1].cover)+'。':'关系已更改，自动母区覆盖不再适用。')+'高重叠也可能是过分割，两个时间点无法确定完整分裂史。')
  }
  for(const j of [1,0])if(boxes[j]&&(ids[j].length||gap))await previews(j,ids[j],boxes[j],extra[j],p,gap)
  if(!scene.dirty&&frames.length===2)links(p,shown,ids[0].concat(extra[0]))
 }
 async function build(item){
  if(!item||!frames[item.i])throw Error('请先选择复核项目。')
  const p=packet(),oldScene=scene,oldStage=phase,oldFrame=frames[item.i],key=configKey()
  if(phase==='sam'&&['sam','noise'].includes(item.stage))await surface(item,p)
  else if(phase==='cells'&&scene&&['lineage','segmentation'].includes(item.stage))await cells(item,p)
  else throw Error('复核阶段已变，请重新选择。')
  if(oldStage!==phase||oldScene!==scene||oldFrame!==frames[item.i]||key!==configKey()||phase==='sam'&&oldFrame.applied!==noiseKey(oldFrame))throw Error('当前结果已变，请重新生成证据。')
  return {context:p.notes.join('\n').slice(0,5500),images:p.images,candidates:p.candidates}
 }
 return {queue,target,build,protectedIds}
})()
function agentQueue(){return reviewEvidence.queue()}
function agentTarget(i,cell){return reviewEvidence.target(i,cell)}
async function agentEvidence(item){return reviewEvidence.build(item)}
