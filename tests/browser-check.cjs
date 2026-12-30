const {chromium}=require('playwright')
require('node:fs').mkdirSync('checks',{recursive:true})
const assert=require('node:assert/strict')
;(async()=>{
 const {createServer}=await import('../service/server.mjs')
 const errors=[],seen=[]
 let blocked=false
 const fakeState={connected:false,authorized:false,message:'',accounts:[]}
 const server=createServer({networkMode:'已使用 Windows 系统代理',networkCode:'SYSTEM AUTH_PROXY API_PROXY',apiKey:'',chatgpt:{status:()=>fakeState},fetchImpl:async(url,opts)=>{
  assert.equal(opts.credentials,'omit')
  assert.equal(opts.body,undefined)
  seen.push(url)
  if(url==='https://auth.openai.com/.well-known/jwks.json')return blocked?
    new Response('<h1>private-content</h1>',{status:403,headers:{'content-type':'text/html'}}):
    Response.json({keys:[{kid:'sample',kty:'RSA',n:'demo',e:'demo'}]})
  assert.equal(url,'https://auth.openai.com/.well-known/openid-configuration')
  return Response.json({issuer:'https://auth.openai.com',token_endpoint:'https://auth.openai.com/api/accounts/oauth/token',jwks_uri:'https://auth.openai.com/.well-known/jwks.json'})
 }})
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 const url='http://127.0.0.1:'+server.address().port
 let browser
 try{
  browser=await chromium.launch({channel:'chrome',headless:true})
  const p=await browser.newPage({viewport:{width:1280,height:800}})
  p.setDefaultTimeout(5000)
  p.on('pageerror',e=>errors.push(e.message))
  await p.route('**/*',route=>route.request().url().startsWith(url)?route.continue():route.abort())
  await p.addInitScript(()=>{Object.defineProperty(navigator,'clipboard',{value:{writeText:async v=>{window.sampleText=v}}})})
  await p.goto(url)
  await p.click('#openConnect')
  await p.selectOption('#provider','chatgpt')
  await p.waitForFunction(()=>authState.model!=='')
  assert.equal(seen.length,0);assert.equal(await p.textContent('#networkLabel'),'已使用 Windows 系统代理')
  await p.click('#checkNetwork')
  await p.waitForFunction(()=>$('networkResult').textContent.includes('JWKS HTTP 200'))
  assert.equal(seen.length,2)
  await p.screenshot({path:'checks/diagnostics.png'})
  fakeState.message='〔TOKEN HTTP 429 JSON〕换取登录凭证失败。'
  await p.click('#endConnect');await p.click('#openConnect')
  await p.waitForFunction(()=>$('chatInfo').textContent.includes('TOKEN HTTP 429'))
  blocked=true
  await p.click('#checkNetwork')
  await p.waitForFunction(()=>$('networkResult').textContent.includes('JWKS HTTP 403 HTML'))
  await p.click('#copyNetwork')
  const code=await p.evaluate(()=>window.sampleText)
  assert.equal(code,'MGX Auto 0.15.1\n网络 SYSTEM AUTH_PROXY API_PROXY\n登录 〔TOKEN HTTP 429 JSON〕\n检测 〔OIDC HTTP 200〕\n检测 〔JWKS HTTP 403 HTML〕')
  assert(!await p.evaluate(()=>document.body.innerText.includes('private-content')))
  assert.deepEqual(errors,[]);console.log('Browser diagnostic UI, consent, redaction and copy passed.')
 } finally {await browser?.close();server.closeAllConnections();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
