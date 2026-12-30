import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {inflateRawSync} from 'node:zlib'

const src=['sam-metrics','export','study-model','study-stats','study-export']
 .map(f=>readFileSync(new URL('../'+f+'.js',import.meta.url),'utf8')).join('\n;\n')
function create(unconfirmed=false){
 const worker={postMessage(message){this.result=message}}
 const api=Function('self',src+'\nreturn {summarize,studySnapshot,book}')(worker)
 const groups=['甲','乙','丙'].map((name,id)=>({name,id})),samples=[]
 let first
 for(const g of groups)for(let i=0;i<3;i++){
  const n=g.id*3+i+1,area=10+n
  const cell=(id,area)=>({id,area,center:[id,.125,-2],reasons:[]})
  const d={growthMode:'manual',early:Array.from({length:3+i},(_,j)=>cell(j+1,area)),meta:{poor:false},conflicts:[],
   late:[10-n,10+n,17,16].map((x,j)=>({...cell(j+1,x),parent:[1,n===1?null:1,2,null][j],autoParent:null,overlap:.6}))}
  d.late[1].assisted=true
  d.late[2].manual=true
  if(n===3){
   Object.assign(d.late[3],{area:6,parent:3,manual:true})
   d.rim=new Set([4])
  }
  if(n===4)d.late[0].manual=d.late[1].manual=true
  if(unconfirmed)for(const r of d.late)r.manual=false
  api.summarize(d)
  const ims=[0,24].map(h=>({name:n+'-'+h+'.tif',W:64,H:64,s:.2,poly:[],alerts:[],pockets:[],meshStats:{junctions:0}}))
  const result=api.studySnapshot(d,ims,['a','b'])
  delete result.sam // exercise the historical four-endpoint workbook
  if(n===1)for(const field of ['growth','meanRgr','hours','edges','growthMode'])delete result[field]
  if(n===2)first=()=>api.book(d,ims)
  samples.push({id:'s'+n,groupId:g.id,name:n===2?'=1+1':'S'+n,result})
 }
 async function run(subset=groups){
  const book={groups:subset,samples:samples.filter(s=>subset.some(g=>s.groupId===g.id))}
  await worker.onmessage({data:{book,methods:{meanSize:'parametric',rate:'rank',meanAsy:'rank',meanRgr:'parametric'}}})
  assert.equal(worker.result.error,undefined)
  return read(worker.result.blob)
 }
 return {groups,run,first}
}
// Decode the generated ZIP entries and the cached numeric or inline string cells.
// Excel omits missing cells, so keep column positions from cell references.
async function read(blob){
 const bytes=Buffer.from(await blob.arrayBuffer()),parts={}
 let pos=0
 while(bytes.readUInt32LE(pos)===0x04034b50){
  const length=bytes.readUInt16LE(pos+26),start=pos+30+length+bytes.readUInt16LE(pos+28)
  const end=start+bytes.readUInt32LE(pos+18)
  const name=bytes.toString('utf8',pos+30,pos+30+length)
  parts[name]=inflateRawSync(bytes.subarray(start,end)).toString()
  pos=end
 }
 const sheets=[...parts['xl/workbook.xml'].matchAll(/<sheet name="([^"]+)"/g)]
 return Object.fromEntries(sheets.map(([,name],i)=>{
  const xml=parts['xl/worksheets/sheet'+(i+1)+'.xml']
  const rows=[...xml.matchAll(/<row [^>]*>(.*?)<\/row>/g)].map(([,text])=>{
   const row=[]
   for(const [,col,cell] of text.matchAll(/<c r="([A-Z])\d+"[^>]*>(.*?)<\/c>/g)){
    const v=cell.match(/<v>(.*?)<\/v>/)?.[1]
    row[col.charCodeAt(0)-65]=v==null?cell.match(/<t>(.*?)<\/t>/)[1]:Number(v)
   }
   return row
  })
  return [name,rows]
 }))
}
test('full experiment export retains raw single-sample rows and uses one point per sample',async()=>{
 const {run,first}=create(),wb=await run(),one=await read(await first())
 assert.equal(Object.keys(wb).length,14)
 assert(Object.keys(wb).every(k=>k.length<=31&&!/[\\/:?*\[\]]/.test(k)))
 assert.equal(wb['样本信息'].length,10)
 for(const name of ['size','parents','asy','growth','边缘排除']){
  assert.deepEqual(wb[name][0].slice(2),one[name][0])
  const recorded=wb[name].filter(row=>row[1]==='=1+1').map(row=>row.slice(2))
  assert.deepEqual(recorded,one[name].slice(1))
 }
 const points=wb['逐样本统计']
 assert.equal(points[1][6],0)
 assert.equal(points[1][7],undefined)
 assert.equal(points[2][6],25) // one division / four late cells, including an unmatched one
 assert.equal(points[2][7],.2)
 assert.match(points[1][8],/旧版/)
 assert.equal(points[1][9],undefined)
 assert.equal(points[1][10],undefined)
 assert.deepEqual(points[2].slice(9),[(17/12-1)/24*100,1,0,24])
 assert.equal(points[3][6],1/3*100)
 assert.equal(points[3][11],1)
 assert.equal(wb['边缘排除'].length,2)
 assert.deepEqual(wb['边缘排除'][1].slice(0,4),['甲','S3',4,3])
 assert.equal(wb['growth'].length,10)
 assert.equal(points[4][10],2)
 assert(Math.abs(points[4][9]-((20/14-1)+(17/14-1))/2/24*100)<1e-12)
 assert.equal(points[7][9],0)
 assert(points[9][9]<0)
 const summary=wb['组汇总']
 assert.deepEqual(summary[1].slice(2,7),[3,3,0,12,1])
 assert.deepEqual(summary[7].slice(2,5),[3,2,1])
 assert.deepEqual(summary[10].slice(2,5),[3,2,1])
 assert.equal(summary[10][5],(points[2][9]+points[3][9])/2)
 assert.deepEqual(summary[11].slice(2,5),[3,3,0])
 assert(Math.abs(summary[11][5]-(points[4][9]+points[5][9]+points[6][9])/3)<1e-12)
 const tests=wb['显著性分析']
 assert.equal(tests.length,17)
 assert.equal(tests[1][4],'Welch ANOVA')
 assert(Math.abs(tests[1][6]-.006327479338843)<1e-12)
 assert.equal(tests[2][7],'Holm')
 assert(Math.abs(tests[2][8]-.042623282257513454)<1e-12)
 assert.equal(tests[2][9],'*')
 assert.equal(tests[5][4],'Kruskal–Wallis')
 assert.equal(tests[6][4],'Mann–Whitney U')
 assert.match(tests[13][0],/细胞生长速率/)
 assert.equal(tests[13][4],'Welch ANOVA')
 assert(Number.isFinite(tests[13][6]))
 assert.equal(tests[14][7],'Holm')
 const prism=Object.keys(wb).filter(k=>k.startsWith('Prism '))
 assert.equal(prism.length,4)
 assert.deepEqual(wb[prism[0]][1],[11,14,17])
 assert.equal(wb[prism[2]][1][0],undefined)
 assert.equal(wb[prism[3]][1][0],undefined)
 assert.deepEqual(wb[prism[3]][2],[points[2][9],points[5][9],points[8][9]])
})
test('subset workbooks recompute contrasts, omit excluded groups and handle one group',async()=>{
 const {groups,run}=create()
 const two=await run([groups[0],groups[2]])
 assert.equal(two['样本信息'].length,7)
 for(const key of ['size','parents','asy','growth','边缘排除','逐样本统计'])assert(two[key].slice(1).every(r=>r[0]!=='乙'))
 const tests=two['显著性分析']
 assert.equal(tests.length,5)
 assert.deepEqual(tests[4].slice(2,5),['甲','丙','Welch t'])
 assert.deepEqual(tests[1].slice(2,5),['甲','丙','Welch t'])
 assert.equal(tests[1][6],tests[1][8])
 assert(Math.abs(tests[1][6]-.00182626066826)<1e-12)
 const one=await run([groups[1]])
 assert(one['显著性分析'].slice(1).every(r=>r[1]==='单组'&&r[6]===undefined))
})
test('legacy or unreviewed records with no RGR never produce a false zero, test or significance',async()=>{
 const {run}=create(true),wb=await run()
 assert.equal(wb.growth.length,1)
 assert(wb['逐样本统计'].slice(1).every(r=>r[9]===undefined))
 assert(wb['组汇总'].slice(-3).every(r=>r[3]===0&&r[4]===3&&r[5]===undefined))
 assert(wb['显著性分析'].slice(-4).every(r=>r[6]===undefined&&r[8]===undefined&&!r[9]))
 const prism=Object.keys(wb).find(k=>k.startsWith('Prism RGR'))
 assert(wb[prism].slice(1).every(r=>!r.length))
})
function project(){
 const groups=['甲','乙','丙','丁'].map((name,i)=>({name,id:'g'+i,capacity:12}))
 const samples=[]
 for(const [i,g] of groups.entries())for(const j of [2,1,0]){
  const id='s'+i+j,one=j===1,n=i*3+j+1
  const sam={count:2,area:211+n,projectedArea:200+n,radius:Math.sqrt((200+n)/Math.PI),
   arc:j===2?null:j*.1,curvature:j===2?null:j*.01,profiles:j===2?4:18}
  const result={files:[id+'.tif'],key:id,size:[[1,n,0,1,2],[2,n+4,1,1,2]],meanSize:n+2,
   parents:[],asy:[],meanAsy:null,rate:null,sam:[sam],poor:false}
  if(!one){
   result.files.push(id+'-24.tif')
   result.parents=[[1,1,.5,n+6,0,0,0],[2,2,.9,n+8,0,1,0]]
   result.rate=0
   result.sam.push({...sam,area:300+n})
   result.size.forEach(row=>row.push(1,''+row[0],''))
  }
  samples.push({id,name:id,groupId:g.id,result,createdAt:'创建 '+id,updatedAt:'更新 '+id})
 }
 return {id:'p1',name:'我的项目',groups,samples:[samples[4],...samples.slice(0,4),...samples.slice(5)]}
}
async function exportProject(book,options,methods={}){
 const worker={postMessage(message){this.result=message}}
 Function('self',src)(worker)
 await worker.onmessage({data:{book,methods,options}})
 assert.equal(worker.result.error,undefined)
 return read(worker.result.blob)
}
test('mixed records preserve manual order, SAM units, missing vs flat domes, project and Prism values',async()=>{
 const book=project(),before=structuredClone(book),wb=await exportProject(book,undefined,{area:'rank'})
 assert.deepEqual(book,before)
 assert.ok(Object.keys(wb).every(k=>k.length<=31&&!/[\\/:?*\[\]]/.test(k)))
 assert.equal(Object.keys(wb).filter(k=>k.startsWith('Prism ')).length,17)
 assert.deepEqual(wb['样本信息'].slice(1).map(row=>row[1]),book.samples.map(s=>s.name))
 assert.equal(wb['样本信息'][1][3],undefined)
 assert.deepEqual(wb['样本信息'][1].slice(4),['创建 s11','更新 s11','','s11','s11','我的项目','单期',12])
 const p=wb['逐样本统计']
 assert.equal(p[0].length,26)
 assert.equal(p[1][6],undefined)
 assert.equal(p[1][13],2)
 assert.equal(p[1][14],216)
 assert.equal(p[1][17],.1)
 assert.equal(p[1][18],.01)
 assert.equal(p[1][19],undefined)
 assert.equal(p[1][25],undefined)
 assert.equal(p[2][17],undefined)
 assert.equal(p[2][20],303)
 assert.equal(p[2][25],10)
 assert.equal(p[4][17],0)
 assert.equal(wb['SAM 明细'].length,21)
 assert.deepEqual(wb['SAM 明细'][2].slice(0,6),['甲','s02','0 h',2,214,203])
 assert.equal(wb['SAM 明细'][2][9],4)
 assert.equal(wb['SAM 明细'][1][12],.1*180/Math.PI)
 assert.equal(wb['SAM 明细'][3][11],10)
 assert.equal(wb['SAM 明细'][3][12],undefined)
 assert.equal(wb['Prism SAM arc 0h (rad)'][3][0],0)
 assert.equal(wb['Prism SAM surface 24h (µm²)'][2][0],undefined)
 assert.equal(wb['组汇总'].length,1+4*17)
 assert.equal(wb['显著性分析'].length,1+7*17)
 assert.equal(wb['显著性分析'][1+5*7][4],'Kruskal–Wallis')
 assert.equal(wb['显著性分析'][2+5*7][7],'Holm')
})
test('single records omit lineage worksheets and time endpoints, and keep five-column cell details',async()=>{
 const book=project()
 book.samples=book.samples.filter(s=>s.result.files.length===1)
 const wb=await exportProject(book)
 for(const name of ['parents','growth','asy','边缘排除'])assert.equal(wb[name],undefined)
 assert.equal(wb.size[0].length,7)
 assert.equal(wb['组汇总'].length,1+4*7)
 assert.equal(wb['样本信息'][1][4],'创建 s11')
 assert.equal(wb['SAM 明细'][1][2],'单期')
 assert.ok(wb['逐样本统计'][0].every(s=>!/24 h|分裂|生长|parents|asy/.test(s)))
 const worker={postMessage(m){this.result=m}}
 Function('self',src)(worker)
 for(const sheets of [['parents','growth'],['summary','prism']]){
  await worker.onmessage({data:{book,options:{sheets,metrics:['rate']}}})
  assert.match(worker.result.error,/不适用于当前样本/)
 }
})
test('selected metrics and selected worksheets are independent, including an explicit empty selection',async()=>{
 const book=project()
 const wb=await exportProject(book,{metrics:['meanSize24','curvature'],sheets:['size','points','summary','prism','sam']})
 assert.deepEqual(Object.keys(wb),['说明','size','逐样本统计','组汇总','Prism SAM curvature 0h (µm⁻¹)','Prism Cell size 24h (µm²)','SAM 明细'])
 assert.equal(wb['组汇总'].length,1+4*2)
 assert.equal(wb['逐样本统计'][0].length,5)
 assert.equal(wb['逐样本统计'][1][3],.01)
 assert.equal(wb['逐样本统计'][1][4],undefined)
 assert.equal(wb['逐样本统计'][2][4],10)
 assert.equal(wb['SAM 明细'][1][4],216)
 const raw=await exportProject(book,{metrics:[],sheets:['info','parents']})
 assert.deepEqual(Object.keys(raw),['说明','样本信息','parents'])
 assert.equal(raw.parents.length,17)
 const notes=await exportProject(book,{sheets:[]})
 assert.deepEqual(Object.keys(notes),['说明'])
})
test('large raw worksheets split at the Excel row limit with a header and every source row exactly once',()=>{
 const split=Function('self',src+'\nreturn studyDetailSheets')({})
 const book=project(),name=id=>book.groups.find(g=>g.id===id).name
 const chunks=split(book.samples,'size','size',['编号'],[16,20,20],name,5)
 assert.deepEqual(chunks.map(c=>c[0]),['size','size 2','size 3','size 4','size 5'])
 const rows=chunks.map(c=>Array.from(c[1]))
 assert.deepEqual(rows.map(r=>r.length),[6,6,6,6,5])
 assert.ok(rows.every(r=>r[0][2]==='编号'))
 assert.deepEqual(rows.flatMap(r=>r.slice(1)),book.samples.flatMap(s=>s.result.size.map(r=>[name(s.groupId),s.name,...r])))
 const large=[{groupId:'g0',name:'测试',result:{size:{length:1048576,1048575:[12]}}}]
 const sheets=split(large,'size','size',['编号'],[16,20,20],name)
 assert.equal(sheets.length,2)
 assert.deepEqual(Array.from(sheets[1][1]),[['实验组','样本名','编号'],['甲','测试',12]])
})

test('L1 and L2 are separated for raw rows, all statistics, Prism and L2 metadata, including single samples',async()=>{
 const projectL1=project(),extra=structuredClone(projectL1.samples)
 for(const s of extra){
  s.id+='_l2'
  const r=s.result
  r.layer='L2'
  r.layerInfo=r.files.map((f,i)=>({depth:2,thickness:1.5,coverage:.85,lowConfidence:.12,corrections:i,medianDepth:i?5.3:null}))
  r.meanSize+=10
  r.size.forEach(row=>row[1]+=10)
 }
 const combined={...projectL1,samples:[...projectL1.samples,...extra]}
 const worker={postMessage(v){this.result=v}}
 const model=Function('self',src+'\nreturn studyModel')(worker)
 assert.throws(()=>model.report(combined,model.metrics[0],'rank'),/分开统计/)
 await worker.onmessage({data:{book:combined}})
 assert.match(worker.result.error,/分开统计/)
 const base=await exportProject(projectL1),one=await exportProject({...combined,layer:'L1'})
 assert.deepEqual(one,base)
 const two=await exportProject({...combined,layer:'L2'})
 assert.deepEqual(two['说明'].find(v=>v[0]==='细胞层'),['细胞层','L2'])
 assert.equal(two.size.length,one.size.length)
 assert.equal(two.size[1][3],one.size[1][3]+10)
 assert.equal(two['样本信息'].length,one['样本信息'].length)
 assert.ok(two['样本信息'].slice(1).every(r=>r[7].endsWith('_l2')))
 assert.equal(two['样本信息'][1][12],'L2')
 assert.deepEqual(two['样本信息'][2].slice(19),[2,1.5,85,12,1,5.3])
 assert.deepEqual(two['SAM 明细'][3].slice(13),['L2',2,1.5,85,12,1,5.3])
 assert.equal(two['组汇总'][1][3],one['组汇总'][1][3])
 assert.equal(two['组汇总'][1][5],one['组汇总'][1][5]+10)
 const prism=Object.keys(two).find(n=>n.startsWith('Prism Cell size '))
 assert.equal(two[prism][1][0],one[prism][1][0]+10)
 assert.equal(two['显著性分析'].length,one['显著性分析'].length)
 assert.deepEqual(await exportProject({...projectL1,samples:extra}),two)
})
