// Main viewer only. All model coordinates, cut strokes, undo snapshots, mesh
// data, agent evidence and exported images stay in their original frames.
function viewDelta(f,x,y){
 const t=f.viewAngle||0
 const c=Math.cos(t),s=Math.sin(t)
 return [x*c+y*s,y*c-x*s]
}
function rotatedBounds(f,full){
 const p=full?[[0,0],[f.W,0],[f.W,f.H],[0,f.H]]:f.poly
 if(!f.viewAngle)return boundsOf(p)
 const c=Math.cos(f.viewAngle),s=Math.sin(f.viewAngle)
 const {cx,cy,w,h}=boundsOf(p.map(([x,y])=>[c*x-s*y,s*x+c*y]))
 return {cx:c*cx+s*cy,cy:c*cy-s*cx,w,h}
}
function mountAlignment(){
 const f=frames[0],paired=frames.length===2
 $('angleToggle').hidden=!paired
 $('angleToggle').setAttribute('aria-expanded','false')
 $('anglePanel').hidden=true
 if(!paired)return
 setViewRotation(f.alignment?.angle||0,'auto')
}
function setViewRotation(angle,mode){
 const f=frames[0],weak=mode==='auto'&&(!f.alignment||f.alignment.weak)
 f.viewAngle=angle*Math.PI/180;f.viewMode=mode
 const value=(angle>0?'+':'')+angle+'°'
 $('angleSlider').value=angle
 $('angleValue').textContent=value
 $('angleToggle').textContent=weak?'0 h 对齐待核对':mode==='auto'?'0 h 已对齐 24 h · '+value:'0 h 视图 · '+value
 $('angleToggle').classList.toggle('warn',weak)
 $('angleNote').classList.toggle('warn',weak)
 $('angleNote').textContent=(weak?'对应不明确，保留原方向，请手动调整。':'正值顺时针。')+'仅旋转视图，分析与导出坐标不变。'
 $('angleReset').disabled=!angle
 if(f.canvas)draw(f)
}
$('angleToggle').onclick=()=>{
 if(frames.length!==2||gesture)return
 const panel=$('anglePanel')
 panel.hidden=!panel.hidden
 $('angleToggle').setAttribute('aria-expanded',String(!panel.hidden))
}
$('angleSlider').oninput=()=>{
 if(!gesture)setViewRotation(+$('angleSlider').value,'manual')
}
$('angleReset').onclick=()=>{if(!gesture)setViewRotation(0,'manual')}
$('angleAuto').onclick=()=>attempt(async()=>{
 if(gesture||frames.length!==2)return
 if(frames.some(f=>f.applied!==noiseKey(f)))return tell('请先更新投影，再重新对齐。',true)
 const match=await request('viewAlignment',{polys:frames.map(f=>f.poly)})
 frames[0].alignment=match
 setViewRotation(match.angle,'auto')
 eachView(f=>fitView(f,false))
})
