// Run via the bundled Node 26 binary with --test. Only ephemeral loopback
// sockets are allowed. No user credentials, external DNS or system CA edits.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import tls from 'node:tls'
import { configureWindowsNetwork } from '../service/windows-network.mjs'
import { checkLoginNetwork, loginRequest, TOKEN, KEYS, DISCOVERY } from '../service/login-diagnostics.mjs'
import { listModels, infer } from '../service/inference.mjs'

const review = {
  case_id:'test',stage:'sam',revision:1,provider:'chatgpt',model:'demo',
  context:'mock',images:[{id:'image1',caption:'pixel',data:'data:image/png;base64,dGVzdA=='}],
  candidates:[{id:'keep',label:'keep'},{id:'defer',label:'defer'}]
}
const decision = {candidate_id:'keep',evidence_ids:['image1'],reason:'fixture',next_check:'test'}
const fakeForm = {grant_type:'authorization_code',code:'local-test-only'}

async function listen(t, server) {
  const sockets = new Set()
  server.on('connection',s=>{
    sockets.add(s)
    s.once('close',()=>sockets.delete(s))
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{
    for(const s of sockets)s.destroy()
    server.close()
  })
  return 'http://127.0.0.1:'+server.address().port
}

function loopbackOnly(t, ...endpoints) {
  const allowed = endpoints.map(url=>new URL(url).port)
  const blocked = []
  const real = net.Socket.prototype.connect
  // Enforce the restriction before DNS lookup, even if a regression silently
  // tries direct access. The listener never connects to the requested origin.
  t.mock.method(net.Socket.prototype,'connect',function(...args){
    const options=Array.isArray(args[0])?args[0][0]:args[0]
    if(options.host!=='127.0.0.1'||!allowed.includes(String(options.port))){
      blocked.push('unexpected socket')
      throw new Error('Outside test loopback denied')
    }
    return real.apply(this,args)
  })
  t.after(()=>assert.deepEqual(blocked,[],'Attempted to bypass the loopback fixture'))
}

test('Windows route is used by built-in fetch for login, keys, models and inference without proxying localhost',async t=>{
  const proxy=http.createServer((_req,res)=>res.writeHead(400).end())
  const hosts=[]
  proxy.on('connect',(req,socket)=>{
    hosts.push(req.url)
    // No real provider is contacted and no provider TLS or HTTP is accepted.
    socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
  })
  const endpoint=await listen(t,proxy)
  const local=await listen(t,http.createServer((_req,res)=>res.end('loopback')))
  loopbackOnly(t,endpoint,local)
  const config=await configureWindowsNetwork({
    platform:'win32',env:{},getSystemRoutes:async()=>({auth:endpoint,api:endpoint})
  })
  t.after(()=>config.restore?.())
  const fetchImpl=config.fetchImpl
  assert.equal(typeof fetchImpl,'function')
  const opts={fetchImpl,token:'local-test-only',provider:'chatgpt',signal:AbortSignal.timeout(5000)}
  const result=await checkLoginNetwork(fetchImpl)
  assert.equal(result.ok,false)
  assert.equal(hosts.length,2)
  assert(hosts.every(host=>host==='auth.openai.com:443'))
  for(const [run,host] of [
    [()=>loginRequest(fetchImpl,TOKEN,fakeForm),'auth.openai.com:443'],
    [()=>listModels(opts),'api.openai.com:443'],
    [()=>infer(review,opts),'api.openai.com:443']
  ]){
    const before=hosts.length
    await assert.rejects(run)
    assert.deepEqual(hosts.slice(before),[host])
  }
  assert.equal(await (await fetch(local+'/auth/callback')).text(),'loopback')
  assert.equal(hosts.length,5)
})

test('local TLS fixture exercises a complete request and streamed response through Node proxy support',async t=>{
  // This temporary key and certificate are valid only for a reserved test
  // hostname. Trust them exclusively in this isolated Node test process.
  const name='mgx-proxy-fixture.invalid'
  let pem
  try{
    pem=execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
      '-subj','/CN='+name,'-addext','subjectAltName=DNS:'+name,'-keyout','-','-out','-'],
      {encoding:'utf8',stdio:['ignore','pipe','pipe']})
  }catch(e){
    if(e.code==='ENOENT')return t.skip('Optional local SSL fixture requires openssl')
    throw new Error('Cannot create local SSL fixture')
  }
  const cert=pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/)[0]
  const key=pem.match(/-----BEGIN (?:RSA )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA )?PRIVATE KEY-----/)[0]
  const previous=tls.getCACertificates()
  tls.setDefaultCACertificates([cert])
  t.after(()=>tls.setDefaultCACertificates(previous))
  const requests=[]
  const fixture=https.createServer({key,cert},async(req,res)=>{
    let body=''
    for await(const data of req)body+=data
    requests.push({path:req.url,method:req.method,auth:req.headers.authorization,body})
    const json=value=>res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(value))
    switch(req.url){
      case '/.well-known/openid-configuration':
        return json({issuer:new URL(DISCOVERY).origin,token_endpoint:TOKEN,jwks_uri:KEYS})
      case '/.well-known/jwks.json':
        return json({keys:[{kty:'RSA',kid:'local',n:'local',e:'AQAB'}]})
      case '/api/accounts/oauth/token':
        return json({id_token:'mock-id',access_token:'local-test-only'})
      case '/v1/models':
        return json({models:[{slug:'demo',visibility:'list'}]})
      case '/v1/responses':{
        const content=[{type:'output_text',text:JSON.stringify(decision)}]
        const event={type:'response.completed',response:{output:[{type:'message',content}]}}
        res.writeHead(200,{'Content-Type':'text/event-stream'})
        res.write('data: '+JSON.stringify(event))
        return res.end('\n\n')
      }
      default:return res.writeHead(404).end()
    }
  })
  const tunnels=[]
  const proxy=http.createServer()
  proxy.on('connect',(req,socket)=>{
    tunnels.push(req.url)
    if(req.url!==name+':443')return socket.destroy()
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
    fixture.emit('connection',socket)
  })
  const endpoint=await listen(t,proxy)
  loopbackOnly(t,endpoint)
  const restore=http.setGlobalProxyFromEnv({https_proxy:endpoint,http_proxy:endpoint,no_proxy:'localhost,127.0.0.1,::1'})
  t.after(()=>{restore();fixture.closeAllConnections()})
  const fetchImpl=(url,opts)=>fetch('https://'+name+new URL(url).pathname,opts)
  assert((await checkLoginNetwork(fetchImpl)).ok)
  const token=await (await loginRequest(fetchImpl,TOKEN,fakeForm)).json()
  const opts={fetchImpl,token:token.access_token,provider:'chatgpt',signal:AbortSignal.timeout(5000)}
  assert.deepEqual((await listModels(opts)).models,['demo'])
  assert.deepEqual(await infer(review,opts),decision)
  assert(tunnels.length>0&&tunnels.every(host=>host===name+':443'))
  assert.equal(requests.length,5)
  assert(requests.slice(0,3).every(r=>r.auth===undefined))
  assert.equal(requests[2].method,'POST')
  assert.deepEqual(Object.fromEntries(new URLSearchParams(requests[2].body)),fakeForm)
  assert(requests.slice(3).every(r=>r.auth==='Bearer local-test-only'))
  const body=JSON.parse(requests[4].body)
  assert.equal(body.stream,true)
  assert.equal(body.store,false)
  assert.equal(body.input[0].content.at(-1).image_url,review.images[0].data)
})
