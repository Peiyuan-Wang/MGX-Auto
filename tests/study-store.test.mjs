import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from '../service/server.mjs'
import { emptyStudy, newStudyProject, recalculateGrowth, validateStudy, studyIdentity, studyLayer } from '../service/study-data.mjs'

const {summarize,studySnapshot}=Function(readFileSync(new URL('../export.js',import.meta.url),'utf8')+
  '\nreturn {summarize,studySnapshot}')()
function sample(i,groupId,split=true){
  const make=(area,k)=>({id:k+1,center:[k+.1,k+.2,k+.3],area,reasons:[]})
  const d={early:[22,28,45].map(make),late:[12,18,47,29].map(make),meta:{poor:false},growthMode:'manual'}
  d.late.forEach((c,k)=>Object.assign(c,{parent:[1,split?1:null,3,null][k],overlap:.7,autoParent:null}))
  d.late[1].manual=true
  d.late[3].reasons=['重叠偏低']
  summarize(d)
  const result=studySnapshot(d,[{name:'0.tif'},{name:'24.tif'}],[(i+1).toString(16).padStart(64,'0'),'f'.repeat(64)])
  const time=new Date().toISOString()
  return {id:randomUUID(),name:'样本'+i,groupId,createdAt:time,updatedAt:time,result}
}
function book(n=1){
  const b=emptyStudy()
  b.projects[0].groups=[]
  for(let i=0;i<n;i++){
    const id=randomUUID()
    b.projects[0].groups.push({id,name:'实验组 '+i,capacity:50})
    b.projects[0].samples.push(sample(i,id,i%2===0))
  }
  return b
}
function mixedBook(allExcluded=false){
  const b=book(2)
  for(const field of ['growth','hours','meanRgr','edges','growthMode'])delete b.projects[0].samples[1].result[field]
  const make=(area,k)=>({id:k+1,center:[k+.1,k+.2,k+.3],area,reasons:[]})
  const d={early:[20,20,20,20,20,20].map(make),meta:{poor:false},rim:new Set([1,2,5]),growthMode:'manual',
    late:(allExcluded?[10]:[10,8,40,12,11,5,6,7,18,20,8]).map(make)}
  d.late.forEach((c,k)=>{
    const parent=[1,2,3,2,4,5,5,5,4,6,null][k]
    Object.assign(c,{parent,overlap:.7,autoParent:k===3?null:parent,
      manual:k!==8&&parent!==null,assisted:k===8})
  })
  summarize(d)
  b.projects[0].samples[0].result=studySnapshot(d,[{name:'0.tif'},{name:'24.tif'}],['a'.repeat(64),'b'.repeat(64)])
  return b
}

function sam(count){
  return {count,area:600,projectedArea:Math.PI*144,radius:12,arc:1.4,curvature:.04,profiles:18}
}
function bothModes(){
  const b=mixedBook(),[pair,single]=b.projects[0].samples,r=pair.result
  r.sam=[sam(r.size.length),sam(r.parents.length)]
  const d={
    early:[{id:1,area:14,center:[1,2,3]},{id:2,area:22,center:[4,5,6]}],late:[],meta:{poor:false},
    sam:[{...sam(2),area:null,arc:null,curvature:null,profiles:0}]
  }
  summarize(d)
  single.result=studySnapshot(d,[{name:r.files[0]}],[r.key.split(':')[0]])
  return b
}
test('project defaults are stable until saved and independent in each new project',()=>{
  const a=emptyStudy(),b=emptyStudy(),c=newStudyProject('新项目')
  assert.deepEqual(a,b)
  assert.deepEqual([a.version,a.projects.length],[2,1])
  assert.deepEqual(a.projects[0].groups.map(g=>g.capacity),[12,12])
  assert.deepEqual(c.groups.map(g=>g.capacity),[12,12])
  assert.notEqual(c.id,newStudyProject('新项目').id)
  a.projects[0].groups[0].capacity=21
  assert.equal(b.projects[0].groups[0].capacity,12)
  a.projects.push(c)
  assert.deepEqual(validateStudy(a),a)
  for(const mutate of [
    b=>b.projects=[],b=>b.projects[1].id=b.projects[0].id,b=>b.projects[1].name=b.projects[0].name,
    b=>b.projects[1].name=' ',b=>b.projects[1].token='x',b=>b.projects[0].groups[0].capacity=51,
    b=>b.projects[0].groups[0].capacity=0,b=>b.projects[0].groups[0].capacity=1.5,
    b=>delete b.projects[0].groups[0].capacity
  ]){
    const bad=structuredClone(a)
    mutate(bad)
    assert.throws(()=>validateStudy(bad),String(mutate))
  }
})
test('a single image and a time series can coexist in each project and keep manual sample order',()=>{
  const b=bothModes(),p=b.projects[0],q=newStudyProject('另一个项目')
  p.samples[0].result.sam[0].arc=Array(18).fill(Math.PI).reduce((a,b)=>a+b)/18
  q.groups=structuredClone(p.groups)
  q.samples=structuredClone(p.samples).reverse()
  b.projects.push(q)
  const clean=validateStudy(b)
  assert.deepEqual(clean,b)
  const [pair,single]=clean.projects[0].samples.map(s=>s.result)
  assert.equal(pair.sam[1].count,10) // retained parents only; one edge exclusion
  assert.deepEqual(single.size,[[1,14,1,2,3],[2,22,4,5,6]])
  assert.deepEqual([single.parents,single.asy,single.meanSize,single.rate,single.meanAsy],[[],[],18,null,null])
  assert.equal('growth' in single,false)
  assert.deepEqual(recalculateGrowth(pair).sam,pair.sam)
  assert.throws(()=>recalculateGrowth(single),/单个样本/)
  single.sam[0].area=700
  single.size[0][1]=100
  assert.equal(p.samples[1].result.sam[0].area,null)
  assert.equal(p.samples[1].result.size[0][1],14)
  const dup=sample(9,p.groups[0].id)
  dup.result=p.samples[1].result
  q.samples.push(dup)
  assert.throws(()=>validateStudy(b),/已保存/)
  q.samples.pop()
  q.groups[0].id=randomUUID()
  assert.throws(()=>validateStudy(b),/本项目/)
})
test('single-sample records reject fabricated links, growth, measurements and mismatched SAM data',()=>{
  for(const mutate of [
    r=>r.files.push('24.tif'),r=>r.key+=':'+'b'.repeat(64),r=>r.size[0].push(0,'',''),
    r=>r.parents.push([]),r=>r.asy.push([]),r=>r.poor=true,r=>r.rate=0,r=>r.meanAsy=0,
    r=>Object.assign(r,{growth:[],hours:24,meanRgr:null,edges:[]}),
    r=>r.meanSize=10,r=>r.size[1][1]=0,r=>r.size[0][2]=Infinity,
    r=>delete r.sam,r=>r.sam=[],r=>r.sam[0].count++,r=>r.sam[0].area=-1,
    r=>r.sam[0].area=2,r=>r.sam[0].radius=9,r=>r.sam[0].projectedArea=null,
    r=>r.sam[0].arc=3.2,r=>r.sam[0].curvature=-.01,r=>r.sam[0].profiles=5.2,r=>r.sam[0].extra=true
  ]){
    const b=bothModes()
    mutate(b.projects[0].samples[1].result)
    assert.throws(()=>validateStudy(b),String(mutate))
  }
  const b=bothModes(),pair=b.projects[0].samples[0].result
  pair.sam[1].count+=pair.edges.length
  assert.throws(()=>validateStudy(b),/SAM/)
  pair.sam.pop()
  assert.throws(()=>validateStudy(b),/SAM/)
})
test('output preferences are optional, limited to known workflows and independent of the original object',()=>{
  const b=emptyStudy()
  for(const outputDefaults of [{},{pair:['xlsx','csv']},{pair:[],single:['sam'],study:['count','rgr']}]){
    const clean=validateStudy({...b,outputDefaults})
    assert.deepEqual(clean.outputDefaults,outputDefaults)
    for(const k in outputDefaults)assert.notEqual(clean.outputDefaults[k],outputDefaults[k])
  }
  for(const outputDefaults of [null,[],{token:[]},{pair:'xlsx'},{single:[' ']},{pair:[1]},
                                {study:['a'.repeat(41)]},{pair:Array(65).fill('xlsx')}]){
    assert.throws(()=>validateStudy({...b,outputDefaults}))
  }
})
test('v1 migration preserves every row and order, assigning capacities independently without fabricating SAM data',()=>{
  const p=mixedBook().projects[0]
  for(let i=2;i<=30;i++)p.samples.push(sample(i,p.groups[1].id))
  const v1={version:1,groups:p.groups.map(({id,name})=>({id,name})),samples:p.samples.reverse()}
  const original=structuredClone(v1),b=validateStudy(v1)
  assert.deepEqual(v1,original)
  assert.deepEqual(validateStudy(original),b)
  assert.deepEqual(b.projects[0].groups.map(g=>g.capacity),[12,30])
  assert.deepEqual(b.projects[0].samples,v1.samples)
  assert.deepEqual(validateStudy(b),b)
  assert.deepEqual(validateStudy({version:1,groups:[],samples:[]}),emptyStudy())
  v1.samples.push(sample(31,p.groups[1].id))
  assert.throws(()=>validateStudy(v1),/30 个/)
})

test('all mode recalculates complete retained families from final links without changing their origin',()=>{
  const b=mixedBook(),[s,legacy]=b.projects[0].samples
  delete s.result.growthMode // 0.12 snapshot
  assert.deepEqual(validateStudy(b),b)
  const old=s.result,before=structuredClone(old)
  const all=recalculateGrowth(old)
  assert.notEqual(all,old)
  assert.deepEqual(old,before)
  assert.equal(all.growthMode,'all')
  assert.deepEqual(all.growth.map(r=>r[0]),[2,3,4,5,6])
  // The two surviving children of mother 4 include an Agent assignment.
  assert.deepEqual(all.growth[2].slice(0,7),[4,20,'5, 9',2,29,1.45,24])
  assert.equal(all.parents[7][7],'采纳 Agent 指定')
  assert(Math.abs(all.meanRgr-(1-.1+.45)/24/5)<1e-12)
  assert.deepEqual(recalculateGrowth(all,'manual'),{...before,growthMode:'manual'})
  assert.deepEqual(recalculateGrowth(all),all)
  s.result=all
  assert.deepEqual(validateStudy(b),b)
  assert.throws(()=>recalculateGrowth(legacy.result),/缺少/)
  assert.throws(()=>recalculateGrowth(old,'invalid'),/方式/)
  for(const mode of ['manual','unsupported',null,undefined]){
    s.result={...all,growthMode:mode}
    assert.throws(()=>validateStudy(b))
  }
  delete s.result.growthMode
  assert.throws(()=>validateStudy(b))
})
test('batch candidates contribute in all mode and remain marked provisional, even after recalculation',()=>{
  const b=mixedBook(),s=b.projects[0].samples[0]
  for(const row of [...s.result.parents,...s.result.edges])
    row[7]=row[1]===null?'未关联':row[0]%2?'候选':'待核查'
  const old=recalculateGrowth({...s.result,provisional:true},'manual')
  delete old.growthMode
  assert.equal(old.meanRgr,null)
  assert.deepEqual(old.growth,[])
  s.result=old
  assert.deepEqual(validateStudy(b),b)
  s.result=recalculateGrowth(old)
  assert.equal(s.result.provisional,true)
  assert.deepEqual(s.result.growth.map(r=>r[0]),[2,3,4,5,6])
  assert.deepEqual(s.result.parents,old.parents)
  assert.deepEqual(validateStudy(b),b)
  const copy=structuredClone(b)
  copy.projects[0].samples[0].result.parents[0][7]='人工确认'
  assert.throws(()=>validateStudy(copy),/批量自动候选/)
  s.result.growth.pop()
  assert.throws(()=>validateStudy(b),/生长速率/)
})
test('default paired export uses the same assignments as library recalculation, including corrections',()=>{
  const cell=(area,i)=>({id:i+1,area,center:[i,0,0],reasons:[]})
  const d={early:[24,21,22].map(cell),late:[10,19,30,14].map(cell),meta:{poor:false}}
  d.late.forEach((r,i)=>Object.assign(r,{parent:[1,1,3,null][i],overlap:.5,autoParent:[1,2,3,3][i],manual:i===1||i===3}))
  d.late[2].reasons=['重叠偏低']
  summarize(d)
  const result=studySnapshot(d,[{name:'0.tif'},{name:'24.tif'}],['a'.repeat(64),'b'.repeat(64)])
  assert.deepEqual(result,recalculateGrowth(result))
  assert.deepEqual(result.growth.map(r=>r.slice(0,5)),[[1,24,'1, 2',2,29],[3,22,'3',1,30]])
  assert.deepEqual(result.parents.map(row=>row[7]),['候选','人工指定','待核查','人工取消'])
  assert.deepEqual(recalculateGrowth(result,'manual').growth,[])
  const b=book()
  b.projects[0].samples[0].result=result
  assert.deepEqual(validateStudy(b),b)
})

test('growth keeps complete confirmed families, skipped late labels and unmodified 0.11 records',()=>{
  const b=mixedBook(),clean=validateStudy(b),[s,old]=clean.projects[0].samples
  assert.deepEqual(clean,b)
  assert.equal('growth' in old.result,false)
  const {size,parents,edges,asy,rate,growth,meanRgr}=s.result
  assert.deepEqual(parents.map(r=>r[0]),[2,3,4,5,6,7,8,9,10,11])
  assert.deepEqual(edges.map(r=>[r[0],r[10],r[11]]),[[1,20,.5]])
  assert.deepEqual(size[0].slice(5,7),[0,''])
  assert.equal(rate,2/10)
  assert.deepEqual(asy.map(r=>r[0]),[2,4])
  assert.deepEqual(growth.map(r=>r[0]),[2,3,5,6])
  assert.deepEqual(growth[0],[2,20,'2, 4',2,20,1,24,0,0])
  assert.deepEqual(growth[2].slice(0,7),[5,20,'6, 7, 8',3,18,.9,24])
  assert(growth[2][7]<0)
  assert(Math.abs(meanRgr-.9/24/4)<1e-12)
  edges[0][11]=0
  growth[0][7]=99
  assert.equal(b.projects[0].samples[0].result.edges[0][11],.5)
  assert.equal(b.projects[0].samples[0].result.growth[0][7],0)
})
test('edge exclusions alone give missing division and growth rates, never zero',()=>{
  const b=mixedBook(true),r=validateStudy(b).projects[0].samples[0].result
  assert.equal(r.parents.length,0)
  assert.equal(r.edges.length,1)
  assert.deepEqual([r.rate,r.meanAsy,r.meanRgr],[null,null,null])
  assert.deepEqual(r.growth,[])
  assert.deepEqual(recalculateGrowth(r),{...r,growthMode:'all'})
  for(const key of ['rate','meanRgr']){
    const bad=structuredClone(b)
    bad.projects[0].samples[0].result[key]=0
    assert.throws(()=>validateStudy(bad))
  }
})
test('growth and edge data must match the original complete families, areas and approval states',()=>{
  for(const mutate of [
    r=>delete r.hours,r=>r.hours=12,r=>r.growth.pop(),r=>r.growth.reverse(),
    r=>r.growth[0][2]='2',r=>r.growth[0][4]=8,r=>r.growth[0][5]=.4,
    r=>r.growth[0][6]=12,r=>r.growth[0][7]=.2,r=>r.growth[0][8]=20,r=>r.meanRgr=0,
    r=>r.parents[0][7]='候选',r=>r.parents[7][7]='人工确认',
    r=>r.edges[0][0]=2,r=>r.edges[0][1]=2,r=>r.edges[0][10]=21,r=>r.edges[0][11]=.51,
    r=>{r.edges[0][3]=13;r.edges[0][11]=.65},r=>r.edges[0][12]='',r=>r.edges=[]
  ]){
    const b=mixedBook()
    mutate(b.projects[0].samples[0].result)
    assert.throws(()=>validateStudy(b),String(mutate))
  }
})

test('study storage uses size, all parents including unmatched, and all asy rows including automatic candidates',()=>{
  const src=book(2),clean=validateStudy(src),[a,b]=clean.projects[0].samples.map(s=>s.result)
  assert.equal(a.meanSize,(22+28+45)/3)
  assert.equal(a.rate,1/4)
  assert.equal(a.meanAsy,.2)
  assert.equal(b.meanAsy,null)
  assert.equal(b.rate,0)
  assert.deepEqual(src,clean)
  a.asy[0][5]=0
  assert.equal(src.projects[0].samples[0].result.asy[0][5],.2)
  assert.throws(()=>validateStudy(clean))
})
test('study validation detects a mismatched file pair, membership, links, measurements, and summary data',()=>{
  assert.throws(()=>validateStudy({...book(),version:0}))
  for(const mutate of [
    b=>b.samples[0].name=' ',b=>b.groups[1].name=b.groups[0].name,
    b=>b.samples[1].id=b.samples[0].id,b=>b.samples[0].groupId=randomUUID(),
    b=>b.samples[0].result.key=b.samples[1].result.key,
    b=>b.samples[0].result.key=b.samples[1].result.key.split(':').reverse().join(':'),
    b=>b.samples[0].result.key='x'.repeat(129),b=>b.samples[0].result.token='not allowed',
    b=>b.samples[0].result.parents[0][1]=null,b=>b.samples[0].result.parents[0][3]=8,
    b=>b.samples[0].result.size[0][1]=Infinity,b=>b.samples[0].result.size[0][6]='2',
    b=>b.samples[0].result.asy=[],b=>b.samples[0].result.asy[0][1]=2,
    b=>b.samples[0].result.meanSize=0,b=>b.samples[0].result.rate=1/3,
    b=>b.samples[0].result.meanAsy=null,b=>b.samples[1].result.meanAsy=0
  ]){
    const src=book(2)
    mutate(src.projects[0])
    assert.throws(()=>validateStudy(src))
  }
})
test('up to ten groups of 50 distinct pairs can be kept, renamed and regrouped',()=>{
  assert.throws(()=>validateStudy(book(11)),/10 个/)
  const src=book(10),{groups,samples}=src.projects[0]
  for(const [i,g] of groups.entries()){
    for(let j=1;j<50;j++)samples.push(sample(10*j+i,g.id))
  }
  assert.equal(validateStudy(src).projects[0].samples.length,500)
  samples[1].groupId=groups[0].id
  assert.throws(()=>validateStudy(src),/50 个/)
  samples[0].groupId=groups[1].id
  samples[0].name='  已转组  '
  assert.equal(validateStudy(src).projects[0].samples[0].name,'已转组')
  samples[0].name=samples[62].name
  assert.throws(()=>validateStudy(src),/重复/)
})

function temp(t){
  const dir=mkdtempSync(join(tmpdir(),'mgx-study-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
async function launch(t,dir){
  let external=0
  const srv=createServer({studyDir:dir,apiKey:'',chatgpt:{},fetchImpl:()=>{external++;throw Error()}})
  await new Promise((ok,fail)=>srv.once('error',fail).listen(0,'127.0.0.1',ok))
  const origin='http://127.0.0.1:'+srv.address().port
  const stop=async()=>{
    if(srv.listening){
      srv.closeAllConnections()
      await new Promise(done=>srv.close(done))
    }
    assert.equal(external,0)
  }
  t.after(stop)
  async function api(body,status=200,path='',headers={}){
    const response=await fetch(origin+'/v1/study'+path,{
      method:body===undefined?'GET':'POST',
      headers:{Origin:origin,'X-MGX':'1','Content-Type':'application/json',...headers},
      body:JSON.stringify(body)
    })
    assert.equal(response.headers.get('cache-control'),'no-store')
    const data=await response.json()
    assert(!JSON.stringify(data).includes(dir))
    if(status===null)return response.status
    assert.equal(response.status,status,data?.error)
    return data
  }
  return {api,stop}
}
test('new ports preserve saved data and a restorable previous snapshot across restarts',async t=>{
  const dir=temp(t),first=await launch(t,dir)
  const initial=await first.api()
  assert.deepEqual(initial,{revision:'empty',book:emptyStudy()})
  assert.equal(await first.api(undefined,200,'/previous'),null)
  assert.deepEqual(readdirSync(dir),[])
  const firstBook=layeredBook()
  firstBook.projects.push(newStudyProject('第二项目'))
  firstBook.outputDefaults={single:['cell-size'],study:['count','rgr']}
  const a=await first.api({...initial,book:firstBook})
  assert.deepEqual(a.book,firstBook)
  await first.stop()
  const second=await launch(t,dir)
  assert.deepEqual(await second.api(),a)
  const update=structuredClone(a)
  update.book.projects[0].samples.length=1
  update.book.projects[0].samples[0].result=recalculateGrowth(update.book.projects[0].samples[0].result)
  update.book.projects[0].samples[0].groupId=a.book.projects[0].groups[1].id
  update.book.projects[0].groups[1].name='重命名'
  const b=await second.api(update)
  assert.deepEqual(await second.api(undefined,200,'/previous'),a)
  const c=await second.api({revision:b.revision,book:a.book})
  assert.notEqual(c.revision,a.revision)
  assert.deepEqual(c.book,a.book)
  assert.deepEqual(await second.api(undefined,200,'/previous'),b)
  if(process.platform!=='win32')assert.equal(statSync(join(dir,'study-v15.sqlite')).mode&0o077,0)
})
test('stale studies cannot replace concurrent writes, and the local API rejects foreign requests',async t=>{
  const dir=temp(t),a=await launch(t,dir),b=await launch(t,dir)
  const left={revision:'empty',book:book()},right={revision:'empty',book:book(2)}
  await a.api(left,403,'',{Origin:'https://foreign.invalid'})
  await b.api(undefined,403,'',{'X-MGX':''})
  await a.api(left,415,'',{'Content-Type':'text/plain'})
  await b.api(right,405,'/previous')
  await b.api({revision:'empty',book:book(11)},400)
  assert.deepEqual(readdirSync(dir),[])
  const status=await Promise.all([a.api(left,null),b.api(right,null)])
  assert.deepEqual(status.slice().sort(),[200,409])
  const saved=await a.api()
  assert.deepEqual(saved.book,status[0]===200?left.book:right.book)
  await b.api(left,409)
  assert.deepEqual(await b.api(),saved)
})
test('unreadable study data is never silently replaced',async t=>{
  const dir=temp(t),file=join(dir,'study-v15.sqlite'),{api}=await launch(t,dir)
  writeFileSync(file,'not a database')
  await api(undefined,500)
  await api({revision:'empty',book:book()},500)
  assert.equal(readFileSync(file,'utf8'),'not a database')
})

function layeredBook(){
  const b=bothModes(),p=b.projects[0]
  const l2=p.samples.map(s=>structuredClone(s))
  for(const s of l2){
    s.id=randomUUID()
    const r=s.result
    r.layer='L2'
    r.layerInfo=r.files.map((_,i)=>({depth:1.7+i,thickness:.8,coverage:.83,lowConfidence:.05,corrections:i,medianDepth:i?null:4.1}))
  }
  p.samples.push(...l2)
  return b
}

test('same hashes and sample names can coexist across layers, with independent edits, RGR and shared capacity',()=>{
  const b=layeredBook(),p=b.projects[0],[l1,one,l2]=p.samples
  assert.deepEqual(validateStudy(b),b)
  assert.equal(studyLayer(l1.result),'L1')
  assert.equal(studyLayer(l2.result),'L2')
  assert.notEqual(studyIdentity(l1.result),studyIdentity(l2.result))
  assert.equal(studyIdentity(l2.result),studyIdentity({...l2.result,key:l2.result.key.split(':').reverse().join(':')}))
  const old=structuredClone(l1)
  l2.result=recalculateGrowth(l2.result,'all')
  delete l2.result.layerInfo[0].medianDepth
  assert.deepEqual(validateStudy(b),b)
  assert.deepEqual(p.samples[0],old)
  assert.ok(one.result.files.length===1)
  p.groups[0].capacity=1
  assert.throws(()=>validateStudy(b),/容量/)
  p.groups[0].capacity=3
  const duplicate=structuredClone(l2)
  duplicate.name='重复原图';duplicate.id=randomUUID()
  duplicate.result.key=duplicate.result.key.split(':').reverse().join(':')
  p.samples.push(duplicate)
  assert.throws(()=>validateStudy(b),/已保存/)
  duplicate.result.key='b'.repeat(64)+':'+'c'.repeat(64)
  duplicate.name=l2.name
  assert.throws(()=>validateStudy(b),/样本名重复/)
})

test('reject malformed or mislabeled L2 snapshots and invalid quality records',()=>{
  for(const change of [
    r=>r.layer='L3',r=>r.layer='L1',r=>delete r.layer,r=>delete r.sam,r=>delete r.layerInfo,r=>r.layerInfo.pop(),
    r=>r.layerInfo[0].depth=NaN,r=>r.layerInfo[0].thickness=0,r=>r.layerInfo[0].lowConfidence=2,
    r=>r.layerInfo[0].coverage=-1,r=>r.layerInfo[0].lowConfidence=.85,r=>r.layerInfo[1].corrections=1.5,
    r=>r.layerInfo[0].medianDepth=-.2,r=>r.layerInfo[0].credentials='bad'
  ]){
    const b=layeredBook()
    change(b.projects[0].samples[2].result)
    assert.throws(()=>validateStudy(b))
  }
})
