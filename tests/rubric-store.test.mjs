import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from '../service/server.mjs'
import { emptyRubricBook, validateRubricBook } from '../service/rubric-book.mjs'

function storage(t){
  const dir=mkdtempSync(join(tmpdir(),'mgx-local-rubric-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
async function launch(t,dir){
  let attempted=0
  const server=createServer({rubricDir:dir,apiKey:'',chatgpt:{},fetchImpl:()=>{attempted++;throw Error()}})
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok))
  function close(){
    if(!server.listening)return
    server.closeAllConnections()
    return new Promise(ok=>server.close(ok))
  }
  t.after(async()=>{await close();assert.equal(attempted,0)})
  const origin='http://127.0.0.1:'+server.address().port
  async function api(body,expected=200,extra={}){
    const response=await fetch(origin+'/v1/rubrics',{
      method:body===undefined?'GET':'POST',body:JSON.stringify(body),
      headers:{Origin:origin,'X-MGX':'1','Content-Type':'application/json',...extra}
    })
    assert.equal(response.headers.get('cache-control'),'no-store')
    assert.equal(response.headers.get('access-control-allow-origin'),null)
    const message=await response.text()
    assert(!message.includes('mgx-local-rubric-'))
    assert(!message.includes('private-registration'))
    if(expected===null)return response.status
    assert.equal(response.status,expected,message)
    return JSON.parse(message)
  }
  return {api,close}
}

test('rubric books are strict independent data across all five scopes',()=>{
  const src=emptyRubricBook()
  assert.deepEqual(Object.keys(src.scopes),['global','sam','noise','segmentation','lineage'])
  for(const s of Object.values(src.scopes))assert.deepEqual(s,{allowEdits:true,rules:[]})
  src.scopes.global.rules.push({enabled:true,text:'  先看证据。\r\n再给建议。  '})
  src.scopes.noise.allowEdits=false
  const book=validateRubricBook(src)
  assert.equal(book.scopes.global.rules[0].text,'先看证据。\n再给建议。')
  assert.equal(book.scopes.sam.rules.length,0)
  book.scopes.global.rules[0].enabled=false
  assert.equal(src.scopes.global.rules[0].enabled,true)
  for(const change of [
    b=>b.version=2,b=>b.user='a',b=>delete b.scopes.lineage,b=>b.scopes.misc={},
    b=>b.scopes.segmentation.allowEdits=1,b=>b.scopes.global.rules[0].token='wrong',
    b=>b.scopes.sam.rules=Array(9).fill({enabled:true,text:'valid'}),
    b=>b.scopes.global.rules[0].enabled='yes',b=>b.scopes.global.rules[0].text=' ',
    b=>b.scopes.global.rules[0].text='\x00',b=>b.scopes.global.rules[0].text='a\x7fb',
    b=>b.scopes.global.rules[0].text='词'.repeat(321),b=>b.scopes.global.rules[0].text='\ud800'
  ]){
    const malformed=structuredClone(src)
    change(malformed)
    assert.throws(()=>validateRubricBook(malformed))
  }
})

test('local settings survive restart, do not touch login files and support replacement and deletion',async t=>{
  const dir=storage(t)
  const registry=join(dir,'registrations.json')
  writeFileSync(registry,'private-registration')
  const first=await launch(t,dir)
  const initial=await first.api()
  assert.deepEqual(initial,{revision:'empty',book:emptyRubricBook()})
  assert.deepEqual(readdirSync(dir),['registrations.json'])
  for(const s of Object.values(initial.book.scopes)){
    s.rules=Array.from({length:8},(_,i)=>({enabled:i%2===0,text:'证'.repeat(319)+i}))
    s.allowEdits=false
  }
  const created=await first.api(initial)
  assert.deepEqual(created.book,initial.book)
  assert.notEqual(created.revision,initial.revision)
  await first.close()
  const {api}=await launch(t,dir)
  assert.deepEqual(await api(),created)
  created.book.scopes.sam.rules.splice(1,2)
  created.book.scopes.sam.rules[0].text='  只复核当前证据  '
  const edited=await api(created)
  assert.equal(edited.book.scopes.sam.rules.length,6)
  assert.equal(edited.book.scopes.sam.rules[0].text,'只复核当前证据')
  assert.deepEqual((await api({revision:edited.revision,book:emptyRubricBook()})).book,emptyRubricBook())
  assert.deepEqual(readdirSync(dir).sort(),['registrations.json','rubrics.json'])
  assert.equal(readFileSync(registry,'utf8'),'private-registration')
  if(process.platform!=='win32')assert.equal(statSync(join(dir,'rubrics.json')).mode&0o077,0)
})

test('rubric API refuses stale writes from other open launchers and invalid or cross-origin writes',async t=>{
  const dir=storage(t)
  const a=await launch(t,dir),b=await launch(t,dir)
  const left=await a.api(),right=await b.api()
  left.book.scopes.lineage.rules.push({enabled:true,text:'左边窗口'})
  right.book.scopes.noise.rules.push({enabled:true,text:'右边窗口'})
  await a.api(left,403,{Origin:'https://invalid.invalid'})
  await b.api(undefined,403,{'X-MGX':''})
  await a.api(left,415,{'Content-Type':'text/plain'})
  await a.api({...left,unknown:'private-registration'},400)
  await b.api({revision:'empty',book:{version:1}},400)
  await a.api({text:'x'.repeat(100*1024)},413)
  assert.deepEqual(readdirSync(dir),[])
  const statuses=await Promise.all([a.api(left,null),b.api(right,null)])
  assert.deepEqual([...statuses].sort(),[200,409])
  const winner=await a.api()
  assert.deepEqual(winner.book,statuses[0]===200?left.book:right.book)
  assert.deepEqual(await b.api(),winner)
  await b.api(right,409)
  assert.deepEqual(await a.api(),winner)
  assert.deepEqual(readdirSync(dir),['rubrics.json'])
})

test('unreadable or corrupted data is never silently replaced and error details stay local',async t=>{
  const dir=storage(t),{api}=await launch(t,dir)
  const initial=await api(),file=join(dir,'rubrics.json')
  writeFileSync(file,'invalid private-registration')
  await api(undefined,500)
  await api(initial,500)
  assert.equal(readFileSync(file,'utf8'),'invalid private-registration')
  assert.deepEqual(readdirSync(dir),['rubrics.json'])
})
