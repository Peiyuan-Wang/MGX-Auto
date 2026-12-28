import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const {outlineRing,bendSAM,checkOutlineMoves,simpleOutline}=Function(['poly.js','outline.js'].map(f=>readFileSync(new URL('../'+f,import.meta.url),'utf8')).join('\n')+'\nreturn {outlineRing,bendSAM,checkOutlineMoves,simpleOutline}')()
const poly=Array.from({length:30},(_,k)=>[240+150*Math.cos(k*Math.PI/15),220+170*Math.sin(k*Math.PI/15)])
const frame={poly,W:480,H:480,s:.21}
test('clockwise arc numbering and outward normals independent of polygon order',()=>{
 for(const path of [poly,[...poly].reverse()]){
  const r=outlineRing(path,20)
  assert(r.points[0][1]<60&&r.normals[0][1]<-.95&&r.normals[5][0]>.94&&r.normals[15][0]<-.94)
  const out=bendSAM({...frame,poly:path},[{point:20,steps:1},{point:1,steps:3}],6)
  assert(out.some((p,i)=>p[1]<path[i][1]-10))
  assert(out.filter((p,i)=>p[1]===path[i][1]&&p[0]===path[i][0]).length>=23)
  assert(simpleOutline(out))
 }
})
test('inward and outward bends are local, do not mutate source or fold it',()=>{
 const before=JSON.stringify(poly)
 const p=bendSAM(frame,[{point:6,steps:-3},{point:7,steps:1}],8)
 assert(p.some(([x],i)=>x<poly[i][0]-15))
 assert(p.filter(([x],i)=>x!==poly[i][0]).length<9)
 assert.equal(JSON.stringify(poly),before)
 assert.throws(()=>bendSAM({...frame,W:394},[{point:6,steps:2}],8))
 assert(!simpleOutline([[0,0],[0,2],[2,0],[2,2]]))
})
test('bad or nonlocal moves rejected; seam and opposite signed displacements accepted',()=>{
 for(const m of [[],[null],[{point:2,steps:0}],[{point:21,steps:1}],[{point:5,steps:1},{point:11,steps:-1}],[{point:2,steps:-1},{point:2,steps:1}]]){
  assert.throws(()=>checkOutlineMoves(m,20))
 }
 checkOutlineMoves([{point:12,steps:-1},{point:3,steps:1}],12)
 assert.throws(()=>checkOutlineMoves([{point:12,steps:-1},{point:4,steps:1}],12))
})
