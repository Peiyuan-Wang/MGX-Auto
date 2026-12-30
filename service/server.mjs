import { createServer as httpServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { infer, listModels, providerName, requireInput, ServiceError, validateReview } from './inference.mjs'

import { checkLoginNetwork } from './login-diagnostics.mjs'
import { createStudyStore, STUDY_LIMIT } from './study-store.mjs'
import { createRubricStore } from './rubric-store.mjs'

const BIND = '127.0.0.1'
const DEFAULT_PAGE = new URL('./app.html',import.meta.url)
const TIMEOUT_MS = 180000
const usageUrl = 'https://chatgpt.com/settings/usage'

function exposedError(err) {
  if (err instanceof ServiceError) return err
  if (err?.safe === true) return new ServiceError(401, err.message)
  if (['TimeoutError','AbortError'].includes(err?.name))
    return new ServiceError(504,'请求超时或已中止，未采纳推理结果。')
  return new ServiceError(502,'无法完成请求。请检查网络或本机登录服务，也可以继续离线复核。')
}

async function readBody(req, limit,limitMessage='请求超出大小限制。请缩小证据图后重试。') {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))
    throw new ServiceError(415, '请使用 JSON 提交。')
  const oversized = () => new ServiceError(413,limitMessage)
  if (Number(req.headers['content-length']) > limit) throw oversized()
  const chunks=[]
  let length=0
  for await (const chunk of req) {
    length += chunk.length
    if (length > limit) throw oversized()
    chunks.push(chunk)
  }
  let body
  try { body=JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch {}
  requireInput(body && typeof body === 'object' && !Array.isArray(body), '请求必须是 JSON 对象。')
  return body
}

function protect(req) {
  const expectedHost=BIND+':'+req.socket.localPort
  if (req.socket.localAddress!==BIND || req.socket.remoteAddress!==BIND || req.headers.host!==expectedHost)
    throw new ServiceError(403,'本服务只接受本机直连。')
  const origin=req.headers.origin
  if ((origin || req.method!=='GET') && origin!=='http://'+expectedHost)
    throw new ServiceError(403,'仅允许同源页面访问。请从启动器打开网页。')
  if (req.headers['x-mgx']!=='1' || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site']!=='same-origin'))
    throw new ServiceError(403,'缺少应用请求头或来源不正确。')
}

// Browser and CLI clients use a single per-process account. The runtime keeps
// account credentials and recent results in memory. No image is stored in jobs.
// Tests can inject an alternate transport via imports only, never via HTTP or flags.
export function createServer(options={}) {
  const {fetchImpl=globalThis.fetch,htmlPath=DEFAULT_PAGE,model=process.env.OPENAI_MODEL||'gpt-5.4-mini'}=options
  let key=(options.apiKey ?? process.env.OPENAI_API_KEY ?? '').trim()
  let chatPromise, page, notice=null
  const chat=()=>chatPromise??=options.chatgpt?Promise.resolve(options.chatgpt):import('./chatgpt.mjs').then(m=>m.createChatGPT({fetch:fetchImpl}))
  const jobs=new Map()
  const rubrics=createRubricStore(options.rubricDir)
  const study=createStudyStore(options.studyDir)

  async function status(){
    let state
    try {state=(await chat()).status()}
    catch {state={connected:false,authorized:false,message:'ChatGPT 登录模块不可用，请检查安装文件。'}}
    const {connected,authorized,pending,welcome,message,label,accounts=[],activeId}=state
    return {apiKey:!!key,model,networkMode:options.networkMode||'默认网络',networkCode:options.networkCode||'',chatgpt:{
      connected:!!connected,authorized:!!authorized,pending:!!pending,welcome:!!welcome,
      message:notice?.message||message||'',label:label||'',activeId:activeId||'',
      accounts:accounts.map(({id,label})=>({id,label})),usageUrl,issue:notice?.code||''
    }}
  }

  async function credential(provider,inference=false){
    if(options.networkBlocked)throw new ServiceError(503,options.networkMode)
    if (providerName(provider)==='api') {
      if (!key) throw new ServiceError(401,'尚未配置 API Key。')
      return key
    }
    const auth=await chat()
    const state=auth.status()
    if (state.pending) throw new ServiceError(409,'正在登录，请稍后再试。')
    if (!state.authorized) throw new ServiceError(401,'请先登录并授权使用 ChatGPT 套餐。')
    if (inference && state.welcome) throw new ServiceError(409,'请在设置中确认 ChatGPT 套餐使用提示。')
    const token=await auth.token()
    if (!token) throw new ServiceError(401,'ChatGPT 授权已失效，请重新登录。')
    return token
  }

  function cancel(job) {
    if (job.status!=='pending') return
    job.status='cancelled'
    job.controller.abort()
  }

  function cancelProvider(provider){
    for(const job of jobs.values()) if(job.provider===provider)cancel(job)
  }

  async function processReview(job,review){
    const signal=AbortSignal.any([job.controller.signal, AbortSignal.timeout(TIMEOUT_MS)])
    try{
      const token=await credential(job.provider,true)
      signal.throwIfAborted()
      const result=await infer(review,{token,fetchImpl,signal})
      signal.throwIfAborted()
      if(job.status!=='pending')return
      if(job.provider==='chatgpt')notice=null
      job.result=result
      job.status='completed'
    } catch(err){
      if(job.status!=='pending')return
      const error=exposedError(err)
      if(job.provider==='chatgpt' && error.code)notice={code:error.code,message:error.message}
      job.error=error.message
      if(error.diagnostic)job.diagnostic=error.diagnostic
      job.status='failed'
    } finally{
      delete job.controller
    }
  }

  function schedule(review){
    if (Array.from(jobs.values()).filter(job=>job.status==='pending').length>=2)
      throw new ServiceError(429,'已有两项判断正在进行，请稍后提交。')
    // Bound retained results without evicting any in-flight job.
    if(jobs.size>=2000)for(const [id,job] of jobs)if(job.status!=='pending'){jobs.delete(id);break}
    const id=randomUUID()
    const {case_id,stage,revision,model,provider}=review
    const job={id,case_id,stage,revision,model,provider,status:'pending',controller:new AbortController()}
    jobs.set(id,job)
    void processReview(job,review)
    return {id}
  }

  // Validate the entire selection before recording any approval. A second
  // identical submission is safe if the original response was lost.
  function checkRubricRevision(current){
    if(current!==undefined && rubrics.read().revision!==current)
      throw new ServiceError(409,'另一窗口已保存规则。请打开「AI 判断规则」，点「重新读取规则」并重新核对。')
  }

  function decide(items){
    requireInput(Array.isArray(items)&&items.length>0&&items.length<=2000,'请提交 1 到 2000 条决定。')
    const seen=new Set()
    for(const rev of new Set(items.map(item=>item?.rubricRevision)))checkRubricRevision(rev)
    const checked=items.map(item=>{
      const {id,revision,candidate_id,decision}=item||{}
      requireInput(!seen.has(id)&&['accept','reject','defer'].includes(decision),'有重复项目或未知决定。')
      seen.add(id)
      const job=jobs.get(id)
      if(!job)throw new ServiceError(404,'任务不存在或已过期。')
      if(job.status!=='completed'||revision!==job.revision||candidate_id!==job.result.candidate_id)
        throw new ServiceError(409,'候选或版本与原任务不符。请重新生成建议。')
      if(job.decision&&job.decision!==decision)throw new ServiceError(409,'该项建议已经处理。')
      requireInput(!(decision==='accept'&&candidate_id==='defer'),'暂缓建议须由人重新判断。')
      return {job,decision}
    })
    for(const {job,decision} of checked)job.decision=decision
    return {ok:true,count:checked.length}
  }

  async function route(req, res){
    const json=(value,code=200)=>{
      res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'})
      res.end(JSON.stringify(value))
    }
    const method=req.method
    if (method==='GET' && ['/','/app.html'].includes(req.url)){
      if(req.headers.host!==BIND+':'+req.socket.localPort || req.socket.localAddress!==BIND || req.socket.remoteAddress!==BIND)
        throw new ServiceError(403,'本服务只接受本机直连。')
      page??=await readFile(htmlPath)
      res.writeHead(200,{
        'Content-Type':'text/html; charset=utf-8',
        'Content-Security-Policy':"frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'; connect-src 'self'"
      })
      return res.end(page)
    }
    protect(req)
    const url=new URL(req.url,'http://'+req.headers.host),path=url.pathname
    if(path==='/v1/study'){
      if(method==='GET')return json(await study.read())
      if(method==='POST')return json(await study.save(await readBody(req,STUDY_LIMIT,'实验记录过大，请先备份已有结果。')))
      throw new ServiceError(405,'请使用 GET 读取实验数据或 POST 保存。')
    }
    if(path==='/v1/study/previous'){
      if(method!=='GET')throw new ServiceError(405,'仅可读取上一版实验数据。')
      return json(await study.read(true))
    }
    if(path==='/v1/rubrics'){
      if(method==='GET')return json(rubrics.read())
      if(method==='POST')return json(rubrics.save(await readBody(req,96*1024,'规则文件过大，请缩减后再保存。')))
      throw new ServiceError(405,'请使用 GET 读取规则或 POST 保存规则。')
    }
    if(method==='GET' && path==='/v1/auth/status')return json(await status())
    if(method==='GET' && path==='/v1/models'){
      const provider=providerName(url.searchParams.get('provider'))
      const token=await credential(provider)
      return json(await listModels({provider,token,fetchImpl,signal:AbortSignal.timeout(30000)}))
    }
    const match=path.match(/^\/v1\/reviews\/([a-f0-9-]{36})(?:\/(decision|cancel))?$/)
    if(match){
      const job=jobs.get(match[1])
      if(!job)throw new ServiceError(404,'任务不存在或已过期。')
      if(method==='GET'&&!match[2]){
        const {controller,...result}=job
        return json(result)
      }
      if(method==='POST'&&match[2]){
        const body=await readBody(req,4096)
        if(match[2]==='cancel'){
          cancel(job)
          return json({id:job.id,status:job.status})
        }
        decide([{...body,id:job.id}])
        return json({ok:true,decision:body.decision})
      }
    }
    if(method==='POST'){
      if(path==='/v1/decisions')return json(decide((await readBody(req,1024*1024)).items))
      if(path==='/v1/reviews'){
        const input=await readBody(req,24*1024*1024)
        checkRubricRevision(input.rubricRevision)
        const review=validateReview(input)
        return json(schedule(review),202)
      }
      const body=await readBody(req,8192)
      if(path==='/v1/auth/check'){
        if(options.networkBlocked)return json({ok:false,results:[{ok:false,message:options.networkMode}]})
        return json(await checkLoginNetwork(fetchImpl))
      }
      if(path==='/v1/auth/key'){
        requireInput(typeof body.key==='string'&&/^[!-~]{0,4096}$/.test(body.key.trim()),'密钥包含无效字符。')
        cancelProvider('api')
        key=body.key.trim()
        return json(await status())
      }
      if(path==='/v1/auth/chatgpt/start'){
        if(options.networkBlocked)throw new ServiceError(503,options.networkMode)
        const {accountId,consent}=body
        requireInput(accountId===undefined||(typeof accountId==='string'&&accountId.length<=512),'账号参数错误。')
        requireInput(consent===undefined||typeof consent==='boolean','授权参数错误。')
        notice=null
        cancelProvider('chatgpt')
        const url=await (await chat()).start({accountId,consent})
        return json({url})
      }
      if(path==='/v1/auth/welcome'){
        requireInput(body.accountId===undefined||typeof body.accountId==='string','账号参数错误。')
        await (await chat()).acknowledge(body.accountId)
        return json(await status())
      }
      if(path==='/v1/auth/logout'){
        cancelProvider('chatgpt')
        notice=null
        await (await chat()).logout()
        return json(await status())
      }
    }
    throw new ServiceError(404,'找不到此操作。')
  }

  const server=httpServer({requestTimeout:45000,headersTimeout:10000},(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('X-Frame-Options','DENY')
    route(req,res).catch(err=>{
      if(res.headersSent||res.destroyed)return
      const error=exposedError(err)
      res.writeHead(error.status,{'Content-Type':'application/json; charset=utf-8'})
      res.end(JSON.stringify({error:error.message,diagnostic:error.diagnostic}))
    })
  })
  server.on('close',()=>{for(const job of jobs.values())cancel(job);jobs.clear();key=''})
  return server
}

function openBrowser(url){
  const [cmd,args]=process.platform==='darwin'?['/usr/bin/open',[url]]:
    process.platform==='win32'?['rundll32.exe',['url.dll,FileProtocolHandler',url]]:['xdg-open',[url]]
  const env={...process.env}
  delete env.OPENAI_API_KEY
  const child=spawn(cmd,args,{env,stdio:'ignore',detached:true,shell:false})
  child.on('error',()=>console.log('未能自动打开网页，请复制上面的网址到 Chrome 或 Edge。'))
  child.unref()
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  let network={}
  if(process.platform==='win32'||process.argv.includes('--windows-network')){
    console.log('MGX Auto 0.15.1  正在检查 Windows 网络设置…')
    try {
      const {configureWindowsNetwork}=await import('./windows-network.mjs')
      const {fetchImpl,mode,networkCode,restore}=await configureWindowsNetwork()
      network={fetchImpl,networkMode:mode,networkCode,restore}
    } catch (err) {
      const message=err?.safe===true?err.message:'无法加载 Windows 网络配置。请检查运行包是否完整。'
      const code=err?.safe===true?err.code:'CONFIG'
      network={networkMode:message,networkCode:'BLOCKED '+code,networkBlocked:true,
        fetchImpl:async()=>{throw new Error('network unavailable')}}
    }
    console.log(network.networkMode)
  }
  const server=createServer(network)
  server.once('close',()=>network.restore?.())
  server.on('error',()=>{console.error('本机服务启动失败，请检查端口占用和权限。');process.exitCode=1})
  server.listen(0,BIND,()=>{
    const url='http://'+BIND+':'+server.address().port+'/'
    console.log('MGX Auto 0.15.1  '+url+'\n分析期间请保留此窗口，按 Ctrl+C 停止本机服务。')
    if(process.argv.includes('--open'))openBrowser(url)
  })
}
