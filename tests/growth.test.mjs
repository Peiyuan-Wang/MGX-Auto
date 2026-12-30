import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
class TraceCanvas{
 constructor(){this.panels=[]}
 getContext(){return this}
 rect(){this.panels.push({colors:[],walls:0})}
 fill(){this.panels.at(-1).colors.push(this.fillStyle)}
 stroke(){this.panels.at(-1).walls++}
 convertToBlob(){return this.panels}
 drawImage(){throw Error('unconfirmed fluorescence layer')}
 beginPath(){} lineTo(){} closePath(){} clip(){} save(){} restore(){}
 fillRect(){} fillText(){}
}
const source=['edge-ring','export','fig','study-model','study-stats','study-chart']
 .map(f=>readFileSync(new URL('../'+f+'.js',import.meta.url),'utf8')).join('\n;\n')
const {summarize,figure,exteriorLabels,studyChart,studyModel}=Function('OffscreenCanvas',
 'const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));\n'+source+'\nreturn {summarize,figure,exteriorLabels,studyChart,studyModel}')(TraceCanvas)
const cell=(id,area,parent=null,manual=true)=>({id,area,parent,manual,reasons:[],xy:[[1,1],[6,1],[4,5]]})
const early=n=>Array.from({length:n},(_,i)=>cell(i+1,100))
const ims=[0,1].map(()=>({s:1,W:12,H:12}))
test('only exterior-connected background defines the rim, ignoring isolated gaps',()=>{
 const W=19,H=W,labels=new Int32Array(W*H)
 for(let y=2;y<18;y+=2)for(let x=2;x<18;x+=2)labels[y*W+x]=x===2||x===16||y===2||y===16?1:2
 labels[8*W+8]=0
 const before=labels.slice()
 assert.deepEqual([...exteriorLabels({W,H},labels)],[1])
 assert.deepEqual(labels,before)
 labels[2*W+8]=0
 assert.deepEqual(exteriorLabels({W,H},labels),new Set([1,2]))
})
test('only rim singles in the inclusive half-area band are dropped, never a normal sibling pair',()=>{
 const d={early:early(6),late:[40,60,39.99,60.01,50,50,50].map((a,i)=>cell(i+1,a,Math.min(i+1,6))),rim:new Set([1,2,3,4,6,7])}
 summarize(d)
 assert.deepEqual(d.excluded.map(c=>c.id),[1,2])
 assert.deepEqual(d.growth.map(c=>c[0]),[3,4,5,6])
 assert.equal(d.rate,1/5)
 assert.equal(d.early[5].rgr,0)
 assert.equal(d.late.length,7)
 assert.equal(d.means[0],100)
 // Simulate correcting a missing sister then exporting again.
 d.late.push(cell(8,80,1));summarize(d)
 assert.equal(d.excluded.length,1)
 assert.equal(d.late[0].edgeExcluded,undefined)
 assert.deepEqual(d.early[0].kids,[1,8])
 assert.equal(d.rate,2/7)
})
test('one observation per complete human-confirmed family, including negative and zero slopes',async()=>{
 const d={growthMode:'manual',early:early(7),late:[
  cell(1,76,1),cell(2,61,2),cell(3,63,2),cell(4,22,3),cell(5,31,3),cell(6,47,3),
  cell(7,80,4),cell(8,62,4,false),{...cell(9,111,5,false),assisted:true},cell(10,85,6,false),cell(11,70)
 ]}
 summarize(d)
 assert.deepEqual(d.growth.map(row=>row.slice(0,7)),[
  [1,100,'1',1,76,.76,24],[2,100,'2, 3',2,124,1.24,24],[3,100,'4, 5, 6',3,100,1,24]])
 assert.deepEqual(d.growth.map(row=>row[8]),[-1,1,0])
 assert.equal(d.meanRgr,0)
 const [left,right]=await figure('growth',d,ims)
 assert.equal(left.walls,3);assert.equal(right.walls,6)
 assert.equal(right.colors[1],right.colors[2])
 assert.equal(new Set(right.colors.slice(3)).size,1)
 assert.equal(new Set(right.colors).size,3)
 for(const c of d.late)c.manual=false
 summarize(d)
 assert.equal(d.meanRgr,null)
 assert.equal(d.growth.length,0)
 assert.deepEqual((await figure('growth',d,ims)).map(p=>p.walls),[0,0])
})
test('negative mean bars extend down from zero and missing values produce no bars',()=>{
 const m=studyModel.metrics.find(m=>m.key==='growth')
 const groups=[{id:'a',name:'A'},{id:'b',name:'B'},{id:'c',name:'C'}]
 const samples=[-.01,.01,null].map((meanRgr,i)=>({groupId:groups[i].id,result:{meanRgr}}))
 const rep=studyModel.report({groups,samples},m,'parametric')
 const svg=studyChart(rep,m,{plot:'bar',err:'sd',links:false,scatter:false},()=>'teal',String,String)
 const bars=[...svg.matchAll(/<rect x="[^"]+" y="([^"]+)" width="[^"]+" height="([^"]+)"/g)].map(m=>m.slice(1).map(Number))
 assert.equal(bars.length,2)
 assert.ok(Math.abs(bars[0][1]-bars[1][1])<1e-8&&bars[0][1]>20)
 assert.ok(Math.abs(bars[0][0]-bars[1][0]-bars[1][1])<1e-8)
})

test('default mode uses retained links without changing source, manual mode and undo never leave stale color',async()=>{
 const d={early:early(5),rim:new Set([4]),late:[
  cell(1,48,1,false),{...cell(2,61,1,false),assisted:true},
  {...cell(3,90,2,false),reasons:['重叠偏低']},cell(4,50,3,false),
  cell(5,54,null),cell(6,119,4),cell(7,38,5,false),cell(8,74,5)
 ]}
 const origins=()=>d.late.map(r=>[r.id,r.manual,r.assisted,r.parent,r.reasons])
 const before=structuredClone(origins())
 const check=async(mothers,kids)=>{
  summarize(d)
  const [left,right]=await figure('growth',d,ims)
  assert.deepEqual(d.growth.map(r=>r[0]),mothers)
  assert.equal(left.walls,mothers.length)
  assert.equal(right.walls,kids)
  assert.deepEqual(d.excluded.map(c=>c.id),[4])
 }
 await check([1,2,4,5],6)
 assert.equal(d.growthMode,'all')
 const all=structuredClone(d.growth)
 d.growthMode='manual';await check([4],1)
 assert.deepEqual(origins(),before)
 d.growthMode='all';d.late[2].parent=null
 await check([1,4,5],5)
 d.late[2].parent=2;await check([1,2,4,5],6)
 assert.deepEqual(d.growth,all)
 assert.deepEqual(origins(),before)
})
