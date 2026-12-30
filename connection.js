// Connection settings do not retain credentials, sample identifiers or review images.
const connectedPage=location.protocol==='http:'&&location.hostname==='127.0.0.1'
const authState={apiKey:false,chatgpt:{},model:''},modelNames={api:'',chatgpt:''}
let provider='local',pollAuth=0
const providerTitle=()=>({local:'本机离线',api:'OpenAI API',chatgpt:'ChatGPT'})[provider]
const canSend=()=>connectedPage&&(provider==='api'?authState.apiKey:provider==='chatgpt'&&authState.chatgpt.authorized&&!authState.chatgpt.pending&&!authState.chatgpt.welcome)
async function api(path,body){
 if(!connectedPage)throw Error('请先从本机启动器打开服务版。')
 let r,data
 try{
  r=await fetch('/v1/'+path,{method:body?'POST':'GET',credentials:'omit',mode:'same-origin',cache:'no-store',referrerPolicy:'same-origin',
   headers:{'X-MGX':'1',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(40000)})
  data=await r.json()
 }catch{throw Error('本机服务未响应。请检查启动窗口，或返回编辑继续手动处理。')}
 if(!r.ok)throw Error(data.error||'请求未成功。')
 return data
}
function renderAuth(){
 const chat=authState.chatgpt
 $('connectFields').hidden=!connectedPage;$('standalone').hidden=connectedPage
 $('apiConfig').hidden=provider!=='api';$('chatConfig').hidden=provider!=='chatgpt'
 $('modelsConfig').hidden=provider==='local'
 $('openConnect').textContent=providerTitle()+' · 连接设置'
 $('keyInfo').textContent=authState.apiKey?'已设置密钥，发送时由服务验证权限。':'尚未设置密钥。'
 $('dropKey').disabled=!authState.apiKey
 $('chatInfo').textContent=(chat.label?chat.label+'　':'')+(chat.pending?'等待浏览器授权':chat.authorized?'已登录并授权套餐':chat.connected?'已登录，尚未授权套餐':'未登录')+'　'+(chat.message||'')
 $('networkLabel').textContent=authState.networkMode||'默认网络'
 $('networkLabel').classList.toggle('issue',authState.networkCode?.startsWith('BLOCKED '))
 $('beginChat').disabled=$('reauth').disabled=!!authState.networkCode?.startsWith('BLOCKED ')
 $('chatInfo').classList.toggle('issue',!!diagnosticTag(chat.message))
 updateCopyButton()
 const select=$('account'),previous=select.value
 select.replaceChildren(...(chat.accounts||[]).map(v=>new Option(v.label,v.id)),new Option('使用其他账号','new'))
 select.hidden=!chat.accounts?.length
 if(chat.accounts?.some(a=>a.id===previous))select.value=previous
 else if(chat.activeId)select.value=chat.activeId
 $('exitChat').disabled=!chat.pending&&!chat.connected
 $('reauth').hidden=!chat.connected&&!chat.accounts?.length
 $('listModels').disabled=provider==='api'?!authState.apiKey:!chat.authorized||chat.pending
 if(!$('model').value)$('model').value=modelNames[provider]||authState.model||''
 if($('review').open)renderActions()
}
async function refreshAuth(status){
 const s=status||await api('auth/status')
 const reload=s.chatgpt.authorized&&(!authState.chatgpt.authorized||authState.chatgpt.activeId!==s.chatgpt.activeId)
 Object.assign(authState,s);renderAuth()
 if(provider==='chatgpt'&&s.chatgpt.welcome&&$('connection').open&&!$('welcome').open)$('welcome').showModal()
 if(provider==='chatgpt'&&reload)$('listModels').click()
 clearTimeout(pollAuth)
 if(s.chatgpt.pending&&$('connection').open)pollAuth=setTimeout(()=>authTask(refreshAuth),1600)
}
async function authTask(fn){
 $('connectErr').textContent=''
 try{await fn()}catch(e){$('connectErr').textContent=e.message}
}
function openSettings(){
 $('consent').checked=false;$('connectErr').textContent=''
 $('connection').showModal();renderAuth()
 if(connectedPage)authTask(refreshAuth)
}
$('openConnect').onclick=$('reviewSettings').onclick=openSettings
$('endConnect').onclick=()=>$('connection').close()
$('connection').onclose=()=>{clearTimeout(pollAuth);$('secret').value='';$('consent').checked=false;renderAuth()}
$('provider').onchange=()=>{
 if(provider!=='local')modelNames[provider]=$('model').value.trim()
 provider=$('provider').value;$('model').value=modelNames[provider]||authState.model||''
 $('secret').value='';$('availableModels').replaceChildren();$('connectErr').textContent=''
 $('modelNote').textContent='请选支持图像和结构化输出的模型。失败时可继续人工复核，程序不会切换计费方式。'
 renderAuth()
 if(provider==='chatgpt'&&authState.chatgpt.authorized){
  if(authState.chatgpt.welcome&&!$('welcome').open)$('welcome').showModal()
  $('listModels').click()
 }
}
async function setKey(key){
 $('secret').value=''
 await refreshAuth(await api('auth/key',{key}))
}
$('putKey').onclick=()=>authTask(()=>{let key=$('secret').value.trim();if(!key)throw Error('请先输入密钥。');return setKey(key)})
$('dropKey').onclick=()=>authTask(()=>setKey(''))
function startLogin(consent){
 const popup=window.open('about:blank','_blank')
 authTask(async()=>{
  if(!popup)throw Error('请允许本机页面打开登录窗口。')
  popup.opener=null
  $('copyStatus').textContent=''
  try{
   const {url}=await api('auth/chatgpt/start',{accountId:$('account').hidden?undefined:$('account').value,consent})
   if(new URL(url).origin!=='https://auth.openai.com')throw Error('无法验证登录地址。')
   popup.location.replace(url)
  }catch(e){popup.close();throw e}
  await refreshAuth()
 })
}
$('beginChat').onclick=()=>startLogin(false)
$('reauth').onclick=()=>startLogin(true)
$('exitChat').onclick=()=>authTask(async()=>refreshAuth(await api('auth/logout',{})))
$('listModels').onclick=()=>authTask(async()=>{
 const forProvider=provider
 $('modelNote').textContent='正在读取模型…'
 const {models,display={}}=await api('models?provider='+provider)
 if(forProvider!==provider)return
 $('availableModels').replaceChildren(...models.map(m=>new Option(display[m]||m,m)))
 if(provider==='chatgpt'&&models.length&&!models.includes($('model').value))$('model').value=models[0]
 $('modelNote').textContent='获取到 '+models.length+' 个模型。点击输入框选择或直接输入，部分模型可能不支持图片或结构化输出。'
})
$('understand').onclick=()=>$('welcome').close()
$('welcome').onclose=()=>authTask(async()=>refreshAuth(await api('auth/welcome',{accountId:authState.chatgpt.activeId})))

// Copy only the allowlisted diagnostic tags, never the callback URL or headers.
let networkCodes=[]
function diagnosticTag(message){
 return String(message||'').match(/^〔(?:TOKEN|JWKS|OIDC|REFRESH|REVOKE) [A-Za-z_0-9 ]{2,80}〕/)?.[0]||''
}
function safeNetworkReport(){
 const error=diagnosticTag(authState.chatgpt?.message)
 const route=authState.networkCode||''
 const safeRoute=/^(?:(?:SYSTEM|ENV) AUTH_(?:PROXY|DIRECT) API_(?:PROXY|DIRECT)|BLOCKED [A-Z_]{1,24})$/.test(route)?['网络 '+route]:[]
 return ['MGX Auto 0.15.1',...safeRoute,...(error?['登录 '+error]:[]),...networkCodes.map(s=>'检测 '+s)].join('\n')
}
function updateCopyButton(){
 $('copyNetwork').hidden=!networkCodes.length&&!diagnosticTag(authState.chatgpt?.message)&&!authState.networkCode?.startsWith('BLOCKED ')
}
$('copyNetwork').onclick=async()=>{
 const report=safeNetworkReport()
 try{
  await navigator.clipboard.writeText(report)
  $('copyStatus').textContent='已复制版本、网络模式和诊断码，不含代理地址。请勿分享登录网址或密钥。'
 }catch{
  $('copyStatus').textContent='请手动复制以下文字　'+report
 }
}
$('checkNetwork').onclick=async()=>{
 const result=$('networkResult')
 $('copyStatus').textContent='';networkCodes=[];updateCopyButton()
 $('checkNetwork').disabled=true;result.hidden=false
 result.classList.remove('issue');result.textContent='正在检查本机服务到 OpenAI 的连接…'
 try{
  const data=await api('auth/check',{})
  networkCodes=data.results.map(r=>diagnosticTag(r.message)).filter(Boolean)
  result.classList.toggle('issue',!data.ok)
  result.textContent=data.results.map(r=>r.message).join('\n')+'\n'+(data.ok?
   '公开接口正常。换取登录凭证仍须实际登录才能验证。':
   '如已修改系统网络设置，请重启程序再检测。')
 }catch(e){result.classList.add('issue');result.textContent=e.message}
 finally{$('checkNetwork').disabled=false;updateCopyButton()}
}
