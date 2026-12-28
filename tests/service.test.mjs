// node --test tests/service.test.mjs — loopback only. Every upstream transport
// is replaced in process. No environment credentials, image files or SDK needed.
import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from '../service/server.mjs'

const pixel='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aBL8AAAAASUVORK5CYII='
const evidence=[{id:'left',caption:'原图',data:pixel},{id:'right',caption:'候选',data:pixel}]
const review={case_id:'cell_0_3',revision:7,provider:'api',model:'example-model',stage:'segmentation',
  candidates:[{id:'keep',label:'保持'},{id:'split',label:'分割'},{id:'defer',label:'人工检查'}],
  images:evidence,context:'仅测试传输',consent:true}
const suggestion={candidate_id:'split',reason:'模拟响应',next_check:'核对分界。',evidence_ids:['left','right']}
const complete=(value=suggestion)=>({type:'response.completed',response:{status:'completed',
  output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]}})
const delta={type:'response.output_text.delta',delta:JSON.stringify(suggestion)}
function stream(...events){
  const bytes=Buffer.from(events.map(e=>': ping\r\nevent: '+e.type+'\r\ndata: '+JSON.stringify(e)+'\r\n\r\n').join(''))
  // Split both CRLF boundaries and UTF-8 text.
  return new Response(new ReadableStream({start(controller){
    for(let i=0;i<bytes.length;i+=5)controller.enqueue(bytes.subarray(i,i+5))
    controller.close()
  }}),{headers:{'Content-Type':'text/event-stream'}})
}
async function launch(t,respond=()=>stream(complete()),opts={}){
  const upstream=[]
  const server=createServer({
    apiKey:'fake-http-key',model:'example-model',htmlPath:new URL('../page.html',import.meta.url),
    chatgpt:{status:()=>({connected:false,authorized:false})},...opts,
    fetchImpl:async(url,init)=>{upstream.push({url,...init});return respond(url,init)}
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}))
  const origin='http://127.0.0.1:'+server.address().port
  async function api(path,body,code=200,headers={}){
    const res=await fetch(origin+'/v1/'+path,{
      method:body===undefined?'GET':'POST',body:JSON.stringify(body),
      headers:{Origin:origin,'X-MGX':'1','Content-Type':'application/json',...headers}
    })
    const raw=await res.text()
    assert.doesNotMatch(raw,/fake-http-key|fake-chat-token|private-claim|base64|raw-secret/)
    assert.equal(res.status,code,raw)
    assert.equal(res.headers.get('access-control-allow-origin'),null)
    assert.equal(res.headers.get('cache-control'),'no-store')
    return JSON.parse(raw)
  }
  async function submit(overrides={}){
    const {id}=await api('reviews',{...review,...overrides},202)
    assert.match(id,/^[a-f0-9-]{36}$/)
    return 'reviews/'+id
  }
  async function poll(path){
    for(let i=0;i<100;i++){
      const result=await api(path)
      if(result.status!=='pending')return result
      await delay(5)
    }
    assert.fail('Local mock did not complete')
  }
  return {origin,api,submit,poll,upstream}
}

test('host, origin, X-MGX, same-origin and JSON guards precede all side effects',async t=>{
  const {origin,api,upstream}=await launch(t)
  const page=await fetch(origin)
  assert.equal(page.status,200)
  assert.match(page.headers.get('content-security-policy'),/connect-src 'self'/)
  await page.text()
  const badHost=await new Promise((resolve,reject)=>{
    request(origin,{headers:{Host:'unrelated.invalid'}},res=>{res.resume();resolve(res.statusCode)})
      .on('error',reject).end()
  })
  assert.equal(badHost,403)
  await api('reviews',review,403,{Origin:'https://unrelated.invalid'})
  await api('reviews',review,403,{Origin:'null'})
  await api('reviews',review,403,{Origin:''})
  await api('reviews',review,403,{'X-MGX':''})
  await api('reviews',review,403,{'Sec-Fetch-Site':'cross-site'})
  await api('reviews',review,415,{'Content-Type':'text/plain'})
  await api('auth/key',{key:'x'.repeat(8192)},413)
  await api('mock',{},404)
  assert.equal(upstream.length,0)
})

test('two providers stay separate, credentials are not exposed, ChatGPT catalog preserves visible order',async t=>{
  let started,connected=false,authorized=false,welcome=true,pending=false
  const chatgpt={
    status:()=>({connected,authorized,pending,welcome:welcome&&authorized,activeId:'opaque',token:'fake-chat-token',accounts:[{id:'opaque',label:'User',subject:'private-claim'}]}),
    start:async args=>{started=args;connected=true;return 'https://auth.openai.com/fake'},
    acknowledge:id=>{assert.equal(id,'opaque');welcome=false},
    token:async()=>'fake-chat-token',
    logout:async()=>{connected=authorized=false}
  }
  const {api,submit,poll,upstream}=await launch(t,(url,{headers})=>{
    if(url.endsWith('/models'))return Response.json(headers.Authorization==='Bearer fake-chat-token'?
      {models:[{visibility:'list',slug:'z',display_name:'Z model'},{visibility:'hide',slug:'x'},{visibility:'list',slug:'a'}]}:
      {data:[{id:'z'},{id:'x'},{id:'x'}]})
    return stream(complete())
  },{apiKey:'',chatgpt})
  assert.equal((await api('auth/status')).apiKey,false)
  await api('models?provider=api',undefined,401)
  assert.equal((await api('auth/key',{key:'fake-http-key'})).apiKey,true)
  assert.deepEqual(await api('models?provider=api'),{models:['x','z']})
  const auth={accountId:'new',consent:true}
  assert.deepEqual(await api('auth/chatgpt/start',auth),{url:'https://auth.openai.com/fake'})
  assert.deepEqual(started,auth)
  await api('models?provider=chatgpt',undefined,401)
  assert.equal((await poll(await submit({provider:'chatgpt'}))).status,'failed')
  assert.equal(upstream.length,1)
  authorized=true
  assert.equal((await api('auth/status')).chatgpt.welcome,true)
  assert.equal((await poll(await submit({provider:'chatgpt'}))).status,'failed')
  assert.equal((await api('auth/welcome',{accountId:'opaque'})).chatgpt.welcome,false)
  pending=true
  assert.equal((await poll(await submit({provider:'chatgpt'}))).status,'failed')
  pending=false
  assert.equal(upstream.length,1)
  assert.deepEqual(await api('models?provider=chatgpt'),{models:['z','a'],display:{z:'Z model',a:'a'}})
  assert.equal((await poll(await submit({provider:'chatgpt'}))).status,'completed')
  assert.equal(upstream.at(-1).headers.Authorization,'Bearer fake-chat-token')
  assert.equal((await api('auth/logout',{})).chatgpt.connected,false)
  assert.equal((await api('auth/key',{key:''})).apiKey,false)
  assert.equal((await poll(await submit())).status,'failed')
  assert.equal(upstream.length,3)
})

test('invalid payloads never reach upstream',async t=>{
  const {api,upstream}=await launch(t)
  for(const detail of [
    {consent:false},{consent:'true'},{stage:'constructor'},{revision:1.2},{provider:'custom'},{model:''},
    {context:'x'.repeat(6001)},{images:[]},{images:[...evidence,...evidence]},
    {images:Array.from({length:13},(_,i)=>({...evidence[0],id:String(i)}))},
    ...['https://example.invalid','file:///tmp/p.png','data:image/jpeg;base64,eA=='].map(data=>({images:[{...evidence[0],data}]})),
    {candidates:review.candidates.slice(1)},{candidates:[...review.candidates,review.candidates[0]]}
  ])assert.ok((await api('reviews',{...review,...detail},400)).error)
  assert.equal(upstream.length,0)
})

test('each stage uses one structured multi-image request, with no local edit or provider options forwarded',async t=>{
  const {api,submit,poll,upstream}=await launch(t)
  for(const stage of ['sam','noise','segmentation','lineage']){
    const path=await submit({stage,localPath:'raw-secret',mock:true,endpoint:'raw-secret',
      images:evidence.map(img=>({...img,metadata:'raw-secret'})),
      candidates:review.candidates.map(c=>({...c,op:'raw-secret'}))})
    const result=await poll(path)
    assert.deepEqual(result.result,suggestion)
    assert.equal(result.decision,undefined)
    assert.equal(result.stage,stage)
    const {url,headers,body,redirect}=upstream.at(-1)
    assert.equal(url,'https://api.openai.com/v1/responses')
    assert.equal(redirect,'error')
    assert.equal(headers.Authorization,'Bearer fake-http-key')
    assert.doesNotMatch(body,/raw-secret|fake-http-key|mock/)
    const msg=JSON.parse(body)
    assert.equal(msg.store,false)
    assert.equal(msg.stream,true)
    assert.equal(msg.text.format.strict,true)
    assert.deepEqual(msg.text.format.schema.properties.candidate_id.enum,['keep','split','defer'])
    assert.deepEqual(msg.text.format.schema.properties.evidence_ids.items.enum,['left','right'])
    assert.equal(msg.input[0].content.filter(item=>item.type==='input_image').length,2)
    assert.equal(JSON.parse(msg.input[0].content[0].text).stage,stage)
    const route=path+'/decision',decision={revision:7,candidate_id:'split',decision:'accept'}
    await api(route,{...decision,revision:8},409)
    await api(route,{...decision,candidate_id:'keep'},409)
    await api(route,decision)
    await api(route,decision)
    await api(route,{...decision,decision:'reject'},409)
    assert.equal((await api(path)).decision,'accept')
  }
  assert.equal(upstream.length,4)
  assert.equal(new Set(upstream.map(q=>JSON.parse(q.body).instructions)).size,4)
})

test('interrupted, refused, invalid and incomplete SSE are never decisions',async t=>{
  let reply
  const {submit,poll}=await launch(t,()=>reply())
  for(const fn of [
    ()=>stream(delta),()=>stream(delta,{type:'response.incomplete'}),
    ()=>stream(delta,{type:'response.failed',response:{error:{code:'unknown'}}}),
    ()=>stream(delta,{type:'response.refusal.done'}),
    ()=>stream({type:'response.completed',response:{output:[{type:'message',content:[{type:'refusal'}]}]}}),
    ()=>new Response('data: bad\n\n'),()=>{throw new Error('raw-secret')},
    ...[{candidate_id:'invented'},{reason:''},{evidence_ids:['other']},{evidence_ids:[]},
      {evidence_ids:['left','left']},{code:'injected'}].map(overrides=>()=>stream(complete({...suggestion,...overrides})))
  ]){
    reply=fn
    const result=await poll(await submit())
    assert.equal(result.status,'failed')
    assert.ok(result.error)
    assert.equal(result.result,undefined)
  }
  reply=()=>stream(delta,{type:'response.completed',response:{status:'completed'}})
  assert.deepEqual((await poll(await submit())).result,suggestion)
})

test('defer cannot be accepted as an edit',async t=>{
  const {api,submit,poll}=await launch(t,()=>stream(complete({...suggestion,candidate_id:'defer'})))
  const path=await submit()
  await poll(path)
  const choice={revision:7,candidate_id:'defer',decision:'defer'}
  await api(path+'/decision',{...choice,decision:'accept'},400)
  await api(path+'/decision',choice)
})

test('quota and transport errors do not cause auto retries, API fallback or leaked details',async t=>{
  const chatgpt={status:()=>({connected:true,authorized:true}),token:async()=>'fake-chat-token'}
  const code='subscription_sharing_usage_limit_exceeded'
  const {submit,poll,api,upstream}=await launch(t,()=>Response.json({error:{code,
    message:'raw-secret'}},{status:429,headers:{'x-request-id':'req_test'}}),{chatgpt})
  const result=await poll(await submit({provider:'chatgpt'}))
  assert.equal(result.status,'failed')
  assert.match(result.error,/限额/)
  assert.deepEqual(result.diagnostic,{http_status:429,shape:'error',code,request_id:'req_test'})
  const state=(await api('auth/status')).chatgpt
  assert.equal(state.issue,'quota')
  assert.equal(state.usageUrl,'https://chatgpt.com/settings/usage')
  assert.equal(state.connected,true)
  assert.equal(upstream.length,1)
  assert.equal(upstream[0].headers.Authorization,'Bearer fake-chat-token')
})

test('direct admission and mid-stream failures preserve safe diagnostics',async t=>{
  const chatgpt={status:()=>({connected:true,authorized:true}),token:async()=>'fake-chat-token'}
  const code='subscription_sharing_unsupported_capability'
  let admitted=false
  const {submit,poll,upstream}=await launch(t,()=>admitted ?
    stream(delta,{type:'response.failed',response:{error:{message:'raw-secret',code,param:'input[0]'}}}) :
    Response.json({detail:'raw-secret'},{status:503}),{chatgpt})
  const failed=await poll(await submit({provider:'chatgpt'}))
  assert.deepEqual(failed.diagnostic,{http_status:503,shape:'detail'})
  admitted=true
  const midway=await poll(await submit({provider:'chatgpt'}))
  assert.deepEqual(midway.diagnostic,{http_status:200,shape:'stream',code,param:'input[0]'})
  assert.equal(midway.result,undefined)
  assert.equal(upstream.length,2)
})

test('pending, concurrency cap, explicit cancellation and API key clearing',async t=>{
  const {api,submit,upstream}=await launch(t,(_,init)=>new Promise((resolve,reject)=>{
    init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true})
  }))
  const first=await submit(),second=await submit()
  await api('reviews',review,429)
  assert.equal((await api(first)).status,'pending')
  await api(first+'/cancel',{})
  assert.equal(upstream[0].signal.aborted,true)
  assert.equal((await api(first)).status,'cancelled')
  assert.equal((await api(second)).status,'pending')
  await api('auth/key',{key:''})
  assert.equal((await api(second)).status,'cancelled')
  assert.equal(upstream[1].signal.aborted,true)
})
test('a stale item blocks the whole draft without committing earlier decisions',async t=>{
 const {api,submit,poll}=await launch(t)
 const path1=await submit(),path2=await submit({case_id:'cell_0_4'})
 await poll(path1);await poll(path2)
 const x={id:path1.split('/')[1],revision:7,candidate_id:'split',decision:'accept'},y={...x,id:path2.split('/')[1]}
 await api('decisions',{items:[x,{...y,revision:6}]},409)
 assert.equal((await api(path1)).decision,undefined)
 await api('decisions',{items:[x,x]},400)
 assert.equal((await api('decisions',{items:[x,y]})).count,2)
 assert.equal((await api(path1)).decision,'accept')
 assert.equal((await api(path2)).decision,'accept')
})

test('network check contacts two public endpoints exclusively without credentials and preserves authentication',async t=>{
 const host='https://auth.openai.com',path=host+'/.well-known/'
 let blocked=false
 const {api,upstream}=await launch(t,(url,init)=>{
   assert.equal(init.credentials,'omit');assert.equal(init.body,undefined);assert.equal(init.headers,undefined)
   assert.equal(init.redirect,'error')
   if(url===path+'jwks.json')return blocked?new Response('raw-secret',{status:403,headers:{'content-type':'text/html'}}):
     Response.json({keys:[{kid:'example',kty:'RSA',n:'mock',e:'mock'}]})
   assert.equal(url,path+'openid-configuration')
   return Response.json({issuer:host,jwks_uri:path+'jwks.json',token_endpoint:host+'/api/accounts/oauth/token'})
 })
 const before=await api('auth/status')
 await api('auth/check',{},403,{'Origin':'https://invalid.example'})
 assert.equal(upstream.length,0)
 const ok=await api('auth/check',{})
 assert.equal(ok.ok,true)
 assert.equal(upstream.length,2)
 blocked=true
 const failure=await api('auth/check',{})
 assert.equal(failure.ok,false)
 assert.match(failure.results[1].message,/JWKS HTTP 403 HTML/)
 assert.deepEqual(await api('auth/status'),before)
})

test('cannot silently use a different login path when Windows route discovery fails',async t=>{
 const {api,upstream}=await launch(t,undefined,{networkBlocked:true,networkMode:'未能读取代理',networkCode:'BLOCKED READ'})
 const st=await api('auth/status')
 assert.equal(st.networkCode,'BLOCKED READ')
 assert.equal((await api('auth/check',{})).ok,false)
 await api('auth/chatgpt/start',{},503)
 await api('models?provider=api',undefined,503)
 assert.equal(upstream.length,0)
})
