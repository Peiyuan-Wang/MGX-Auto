// Windows 0.11. Read the interactive user's actual HTTPS routes at launch.
// Route selection is finished before any OAuth/API request is constructed.
// Only the current Node process changes. No system settings or profiles are written.
import http from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { win32 } from 'node:path'

const runFile = promisify(execFile)
const failure = (message,code='CONFIG') => Object.assign(new Error(message), {safe:true,code})
const origins = new Set(['https://auth.openai.com','https://api.openai.com'])
const localOnly = 'localhost,127.0.0.1,::1'
const readError = () => failure('无法读取当前用户的 Windows 系统代理。请检查 Windows PowerShell 是否可用，重新启动程序。联网请求已暂停。','READ')
const conflict = () => failure('Windows 为这些接口选择了不同的代理。本版无法同时使用多台代理，请联系网络管理员确认网络设置。','SPLIT')

// Use .NET Framework on Windows PowerShell. The OS evaluates per-protocol
// rules, configuration scripts and bypass lists. The script and all target
// URLs are constants. No account information, code or image is passed to it.
const script = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
  $settings = [System.Net.WebRequest]::GetSystemWebProxy()
  if ($null -eq $settings) { exit 3 }
  function Resolve-MgxDestination([string]$value) {
    $dest = [System.Uri]$value
    $proxy = $settings.GetProxy($dest)
    if ($null -eq $proxy -or $dest.Equals($proxy)) { return $null }
    if ($proxy.UserInfo -or $proxy.Query -or $proxy.Fragment -or $proxy.AbsolutePath -ne '/') { exit 4 }
    return $proxy.AbsoluteUri
  }
  $routes = [ordered]@{
    auth = (Resolve-MgxDestination 'https://auth.openai.com/api/accounts/oauth/token')
    keys = (Resolve-MgxDestination 'https://auth.openai.com/.well-known/jwks.json')
    oidc = (Resolve-MgxDestination 'https://auth.openai.com/.well-known/openid-configuration')
    api = (Resolve-MgxDestination 'https://api.openai.com/v1/responses')
    models = (Resolve-MgxDestination 'https://api.openai.com/v1/models')
  }
  $text = ConvertTo-Json -InputObject $routes -Compress
  [Console]::Out.WriteLine($text)
} catch { exit 3 }
`

export async function readWindowsRoutes(env=process.env,execute=runFile) {
  const root=env.SystemRoot||env.SYSTEMROOT||env.windir
  if(!root||!/^[a-z]:[\\/]/i.test(root))throw readError()
  const system=win32.join(root,'System32')
  const powershell=win32.join(system,'WindowsPowerShell','v1.0','powershell.exe')
  const safeEnv={SystemRoot:root,windir:root,PATH:[system,root,win32.dirname(powershell)].join(';')}
  for(const key of ['USERPROFILE','APPDATA','LOCALAPPDATA','ProgramData','ProgramFiles','SystemDrive','TEMP','TMP'])
    if(env[key])safeEnv[key]=env[key]
  let data
  try {
    const {stdout}=await execute(powershell,['-NoLogo','-NoProfile','-NonInteractive','-Command',script],
      {timeout:15000,windowsHide:true,shell:false,encoding:'utf8',maxBuffer:16384,env:safeEnv})
    data=JSON.parse(stdout.replace(/^\uFEFF/,'').trim())
  } catch {throw readError()}
  if(!data||typeof data!=='object'||!['auth','keys','oidc','api','models'].every(k=>Object.hasOwn(data,k)))throw readError()
  const auth=route(data.auth),api=route(data.api)
  if(auth!==route(data.keys)||auth!==route(data.oidc)||api!==route(data.models))throw conflict()
  return {auth,api}
}

function proxyURL(value) {
  const invalid=()=>failure('代理地址格式不受支持。仅支持不含账号密码的 HTTP 或 HTTPS 代理，请联系网络管理员。','UNSUPPORTED')
  if(typeof value!=='string'||!/^https?:\/\/[^\s/?#@\\]+\/?$/i.test(value))throw invalid()
  let p
  try {p=new URL(value)}catch{throw invalid()}
  if(!p.hostname||p.username||p.password||p.port==='0'||p.pathname!=='/'||origins.has(p.origin))throw invalid()
  return p.href
}
function route(val) {
  if(val===null)return null
  if(typeof val!=='string'||!val.trim())throw readError()
  return proxyURL(val)
}

// Resolve environment exceptions for the only two permitted, fixed HTTPS
// hosts. Give Node exact exceptions rather than forwarding wildcard text.
function bypassed(host,exceptions) {
  for(const rule of exceptions.toLowerCase().split(/[,\s]+/).filter(Boolean)) {
    if(rule==='*')return true
    if(/^[\d.]+\/\d{1,2}$/.test(rule)||rule==='::1')continue
    const parts=/^(\*?\.?[a-z0-9_][\w.-]*|\[[a-f0-9:]+\])(?::([0-9]{1,5}))?$/.exec(rule)
    if(!parts||parts[2]&&(+parts[2]<1||+parts[2]>65535))
      throw failure('NO_PROXY 中有本版无法识别的例外规则，请联系网络管理员核对。','EXCEPTIONS')
    if(parts[2]&&+parts[2]!==443)continue
    const key=parts[1].replace(/^\*/,'')
    if(key.startsWith('.')?host.endsWith(key):host===key)return true
  }
  return false
}

export async function configureWindowsNetwork({
  platform=process.platform,env=process.env,runtime=globalThis,
  install=http.setGlobalProxyFromEnv,getSystemRoutes=readWindowsRoutes
}={}) {
  if(platform!=='win32')throw failure('此网络选项仅供 Windows 使用。')
  if(env.NODE_TLS_REJECT_UNAUTHORIZED==='0')throw failure('请恢复系统证书验证后再试。')
  if(env.NODE_USE_ENV_PROXY==='1')throw failure('请从本包的 Windows 启动器重新打开程序。')
  const explicit=(env.https_proxy||env.HTTPS_PROXY||'').trim()
  let source,auth,api
  if(explicit) {
    source='ENV'
    auth=api=proxyURL(explicit)
  }else{
    source='SYSTEM'
    let routes
    try {routes=await getSystemRoutes(env)}catch(err){if(err?.safe===true)throw err;throw readError()}
    auth=route(routes?.auth)
    api=route(routes?.api)
  }
  const exceptions=env.no_proxy||env.NO_PROXY||''
  if(auth&&bypassed('auth.openai.com',exceptions))auth=null
  if(api&&bypassed('api.openai.com',exceptions))api=null
  if(auth&&api&&auth!==api)throw conflict()
  const proxy=auth||api
  let restore
  if(proxy){
    if(typeof install!=='function')throw failure('请使用试用包中自带的 Node.js 运行。')
    const no_proxy=[localOnly,...(auth?[]:['auth.openai.com']),...(api?[]:['api.openai.com'])].join(',')
    try {restore=install({https_proxy:proxy,http_proxy:proxy,no_proxy})}
    catch {throw failure('启用已配置的代理失败。请检查系统代理设置，重启程序。','INSTALL')}
  }
  const kind=source==='ENV'?'环境代理':'Windows 系统代理'
  const mode=auth===api?(auth?'已使用 '+kind:'登录和模型请求均直连'):
    '登录'+(auth?'走 '+kind:'直连')+'，模型请求'+(api?'走 '+kind:'直连')
  const networkCode=source+' AUTH_'+(auth?'PROXY':'DIRECT')+' API_'+(api?'PROXY':'DIRECT')
  const send=runtime.fetch
  const fetchImpl=async(input,init)=>{
    let url
    try{url=new URL(input?.url??input)}catch{}
    if(!url||!origins.has(url.origin)||url.username||url.password)
      throw failure('此服务仅允许访问官方授权与推理接口。')
    // One request, one OS-selected route. No retry via another exit on error.
    return send(input,{...init,redirect:'error'})
  }
  return {mode,networkCode,fetchImpl,restore}
}
