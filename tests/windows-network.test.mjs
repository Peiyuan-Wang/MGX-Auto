import test from 'node:test'
import assert from 'node:assert/strict'
import {configureWindowsNetwork, readWindowsRoutes} from '../service/windows-network.mjs'
import {loginRequest,TOKEN} from '../service/login-diagnostics.mjs'

const proxy='http://127.0.0.1:3128'
const config={auth:proxy,keys:proxy,oidc:proxy,api:proxy,models:proxy}
const probe=(data,execute=async()=>({stdout:'\uFEFF'+JSON.stringify(data)+'\r\n'}))=>readWindowsRoutes(
  {SystemRoot:'C:\\Windows',USERPROFILE:'C:\\Users\\临时 测试',OPENAI_API_KEY:'secret',HTTPS_PROXY:'secret',NODE_OPTIONS:'secret'},execute)
function options(env={},routes={auth:proxy,api:proxy}){
 const configs=[],calls=[]
 return {platform:'win32',env,configs,calls,install(obj){configs.push(obj);return ()=>{}},
   runtime:{fetch:async(url,opts)=>{calls.push([url,opts]);return 'mock'}},getSystemRoutes:async()=>routes}
}

test('Windows resolver uses a fixed OS executable, standard .NET proxy lookup, fixed destinations and no inherited credentials',async()=>{
 const info=await probe(config,async(file,args,options)=>{
  assert.equal(file,'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  assert.deepEqual(args.slice(0,4),['-NoLogo','-NoProfile','-NonInteractive','-Command'])
  assert.equal(args.length,5)
  assert.match(args.at(-1),/GetSystemWebProxy\(\)/)
  assert.match(args.at(-1),/\$dest.Equals\(\$proxy\)/)
  assert.match(args.at(-1),/api\/accounts\/oauth\/token/)
  assert.match(args.at(-1),/v1\/responses/)
  assert.equal(options.shell,false);assert.equal(options.windowsHide,true)
  assert.equal(options.timeout,15000)
  assert(!JSON.stringify(options).includes('secret'))
  return {stdout:JSON.stringify(config)}
 })
 assert.deepEqual(info,{auth:proxy+'/',api:proxy+'/'})
 const split=await probe({...config,auth:null,oidc:null,keys:null})
 assert.deepEqual(split,{auth:null,api:proxy+'/'})
})
test('no HTTPS_PROXY + Windows proxy leads to one private process proxy for login and API',async()=>{
 const o=options(Object.freeze({}))
 const out=await configureWindowsNetwork(o)
 assert.equal(out.mode,'已使用 Windows 系统代理')
 assert.equal(out.networkCode,'SYSTEM AUTH_PROXY API_PROXY')
 assert.deepEqual(o.configs,[{http_proxy:proxy+'/',https_proxy:proxy+'/',no_proxy:'localhost,127.0.0.1,::1'}])
 assert.doesNotMatch(JSON.stringify(out),/127\.0\.0\.1|3128/)
 for(const url of [TOKEN,'https://api.openai.com/v1/models'])
   await out.fetchImpl(url,{redirect:'follow'})
 assert(o.calls.every(([,init])=>init.redirect==='error'))
 for(const url of ['https://user@auth.openai.com','https://auth.openai.com:4096','http://api.openai.com','http://127.0.0.1','https://auth.openai.com.invalid','invalid'])
   await assert.rejects(out.fetchImpl(url),/官方授权/)
 assert.equal(o.calls.length,2)
})
test('system bypass and direct are distinct from a failed read',async()=>{
 for(const [auth,api,expect] of [[null,proxy,'auth.openai.com'],[proxy,null,'api.openai.com'],[null,null,null]]){
  const opts=options({},{auth,api})
  const info=await configureWindowsNetwork(opts)
  if(expect)assert(opts.configs[0].no_proxy.endsWith(expect))
  else {assert.equal(opts.configs.length,0);assert.equal(info.networkCode,'SYSTEM AUTH_DIRECT API_DIRECT')}
 }
 for(const data of [null,{}, {auth:proxy,api:proxy}, {...config,auth:''}, {...config,models:'http://other.invalid'}])
   await assert.rejects(probe(data),e=>e.safe===true&&!/other.invalid/.test(e.message))
 for(const execute of [async()=>{throw Error('secret')},async()=>({stdout:'secret'})])
   await assert.rejects(probe(null,execute),e=>e.code==='READ'&&!e.message.includes('secret'))
})
test('explicit proxy settings and NO_PROXY exclusions take precedence without modifying the parent',async()=>{
 const env=Object.freeze({HTTPS_PROXY:'http://proxy.example:8080',NO_PROXY:'.example.org, localhost,127.0.0.1,auth.openai.com:443,[::1]'})
 const o=options(env)
 o.getSystemRoutes=async()=>{throw Error('unnecessary system read')}
 const n=await configureWindowsNetwork(o)
 assert.equal(n.networkCode,'ENV AUTH_DIRECT API_PROXY')
 assert.equal(o.configs[0].https_proxy,'http://proxy.example:8080/')
 assert(o.configs[0].no_proxy.includes('auth.openai.com'))
 for(const rule of ['*.openai.com','.openai.com','*']){
  const v=options({https_proxy:proxy,no_proxy:rule})
  assert.equal((await configureWindowsNetwork(v)).networkCode,'ENV AUTH_DIRECT API_DIRECT')
  assert.equal(v.configs.length,0)
 }
})
test('never change route on a 403, silently use direct on setup error or send untrusted exception text',async()=>{
 const o=options()
 let count=0
 o.runtime.fetch=async()=>{count++;return Response.json({error:{code:'unsupported_country_region_territory'}},{status:403})}
 await assert.rejects(loginRequest((await configureWindowsNetwork(o)).fetchImpl,TOKEN,{grant_type:'authorization_code'}),/HTTP 403 JSON unsupported_country_region_territory/)
 assert.equal(count,1)
 for(const extra of [{install:null},{platform:'darwin'},{install(){throw Error('private-host')}},
  {getSystemRoutes:async()=>{throw Error('private-host')}},{getSystemRoutes:async()=>({auth:'http://private-host',api:proxy})},
  {getSystemRoutes:async()=>({auth:'http://private-host:secret@x/',api:null})},{getSystemRoutes:async()=>({})},
  ...[{NODE_TLS_REJECT_UNAUTHORIZED:'0'},{NODE_USE_ENV_PROXY:'1'},{HTTPS_PROXY:'socks://private-host'},
    {HTTPS_PROXY:'http://private-host/script.pac'},{HTTPS_PROXY:'https://user:password@private-host'},
    {HTTPS_PROXY:'http://private-host:987654'}, {HTTPS_PROXY:proxy,NO_PROXY:'bad;private-host'}].map(env=>({env}))]){
  await assert.rejects(configureWindowsNetwork({...options(),...extra}),e=>e.safe===true&&!/password|secret|private-host/.test(e.message))
 }
})
test('proxy tunnel rejection and upstream HTTP response have distinct non-sensitive messages',async()=>{
 for(const status of [403,407,502]){
  const fetchImpl=async()=>{throw Object.assign(new Error('private-host'),{cause:new Error('Proxy response ('+status+') !== 200 when HTTP Tunneling')})}
  await assert.rejects(loginRequest(fetchImpl,TOKEN,{}),e=>e.message.startsWith('〔TOKEN PROXY '+status+'〕')&&!e.message.includes('private-host'))
 }
})
