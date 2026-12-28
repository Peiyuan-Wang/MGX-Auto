// Only fixed labels, HTTP status numbers and allowlisted protocol codes can reach the UI.
// Never emit URLs, response text, exception messages, credentials or proxy settings.
const HOST = 'https://auth.openai.com';
export const DISCOVERY = HOST + '/.well-known/openid-configuration';
export const KEYS = HOST + '/.well-known/jwks.json';
export const TOKEN = HOST + '/api/accounts/oauth/token';
const names = { TOKEN:'换取登录凭证', JWKS:'读取身份验证公钥', OIDC:'读取登录配置', REFRESH:'刷新登录凭证', REVOKE:'撤销授权' };
const terminalCodes = new Set(['invalid_grant','invalid_refresh_token','token_expired','refresh_token_expired','refresh_token_invalidated','refresh_token_reused']);
const reasons = new Map([
  ['invalid_client','应用注册无效，请在连接设置中核对所选账号。'],
  ['invalid_scope','当前请求的授权范围未获支持，请核对客户端权限。'],
  ['invalid_request','授权请求未被接受，请关闭登录页并从程序重新发起。'],
  ['unauthorized_client','当前客户端未获准使用该登录方式。'],
  ['access_denied','授权请求被拒绝，请核实账号、工作区或网络策略。'],
  ['unsupported_country_region_territory','服务方提示当前国家或地区不受支持，请核对可用范围。'],
  ['temporarily_unavailable','授权服务暂时不可用，请稍后重新登录。'],
  ['server_error','授权服务发生错误，请稍后重新登录。']
]);
function problem(stage, code, hint, props={}) {
  const text = '〔'+stage+' '+code+'〕'+names[stage]+'失败。'+hint;
  return Object.assign(new Error(text),{safe:true, stage, ...props});
}
function networkProblem(stage, err) {
  const code=err?.cause?.code || err?.code;
  for(const cause of [err,err?.cause,err?.cause?.cause]){
    const msg=cause?.message;
    if(typeof msg!=='string')continue;
    const status=/^Proxy response \(([1-5]\d{2})\) !== 200 when HTTP Tunneling$/.exec(msg)?.[1]||
      (msg==='Proxy Authentication Required (407)'?'407':null);
    if(status)return problem(stage,'PROXY '+status,status==='407'?'代理要求身份验证，请联系网络管理员。':'代理未建立加密通道，请检查已配置的代理服务。');
  }
  if(err?.name==='TimeoutError'||err?.name==='AbortError'||['UND_ERR_CONNECT_TIMEOUT','ETIMEDOUT','UND_ERR_HEADERS_TIMEOUT'].includes(code))
    return problem(stage,'TIMEOUT','连接超时，请检查当前网络。');
  if(['EAI_AGAIN','ENOTFOUND'].includes(code))
    return problem(stage,'DNS','域名解析失败，请检查本机或单位网络配置。');
  if(typeof code==='string'&&/^(?:ERR_TLS_|ERR_SSL_|CERT_|UNABLE_TO_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT|ERR_OSSL_)/.test(code))
    return problem(stage,'TLS','未能建立可信的加密连接。请核对系统时间和受信任证书，勿关闭证书验证。');
  if(code==='ECONNREFUSED')return problem(stage,'REFUSED','连接被拒绝，请核对网络或已配置的代理服务。');
  return problem(stage,'NETWORK','请求未正常完成，请检查网络环境和单位访问策略。');
}
function statusHint(status) {
  if(status===403)return '请求被拒绝，请核对网络或服务访问策略。单凭此状态无法判断具体原因。';
  if(status===407)return '代理要求身份验证，请联系网络管理员。';
  if(status===429)return '请求受到限制，请稍后再登录，避免连续尝试。';
  if(status===401)return '请求未获授权，请从程序重新发起登录。';
  if(status===400)return '授权请求未被接受，请重新发起登录，勿刷新回调页。';
  if(status>=500)return '服务或网络网关暂时异常，请稍后重试。';
  if(status>=300&&status<400)return '请求被重定向。请检查网络是否要求先完成上网认证。';
  return '未收到预期的授权响应，请核对网络或联系支持。';
}
function responseType(res) {
  const t=(res.headers?.get('content-type')||'').split(';')[0].trim().toLowerCase();
  if(t==='text/html'||t==='application/xhtml+xml')return 'HTML';
  if(t==='application/json'||t.endsWith('+json'))return 'JSON';
  return 'OTHER';
}
export async function loginRequest(fetcher,url,form) {
  const stage = url===KEYS?'JWKS':url===DISCOVERY?'OIDC':url===TOKEN?
    (form?.grant_type==='refresh_token'?'REFRESH':'TOKEN'):'REVOKE';
  let res;
  try {
    res=await fetcher(url,{signal:AbortSignal.timeout(15000),redirect:'error',credentials:'omit',
      ...(form && {method:'POST',body:new URLSearchParams(form)})});
  } catch(err) { throw networkProblem(stage,err); }
  const type=responseType(res);
  if(res.status!==200) {
    let code;
    if(type!=='HTML') {
      try {
        const body=await res.json();
        code=body?.error?.code||body?.error||body?.code;
      }catch{}
    } else { try { await res.body?.cancel(); } catch{} }
    const terminal=terminalCodes.has(code);
    const hint=terminal?'请重新使用 ChatGPT 登录。':reasons.get(code)||statusHint(res.status);
    const tag='HTTP '+res.status+' '+type+((terminal||reasons.has(code))?' '+code:'');
    throw problem(stage,tag,hint,{terminal,invalidGrant:code==='invalid_grant',retry:res.status>=500});
  }
  if(stage==='REVOKE')return res;
  return {async json(){
    let data;
    try {data=await res.json();} catch(e) {
      if(e?.name==='TimeoutError'||e?.name==='AbortError')throw networkProblem(stage,e);
      throw problem(stage,'HTTP 200 '+type+' FORMAT','返回内容格式异常，请确认网络是否拦截了授权页面。');
    }
    if(!data||typeof data!=='object'||Array.isArray(data)||
      (stage==='JWKS'&&(!Array.isArray(data.keys)||!data.keys.length))||
      (stage==='OIDC'&&data.issuer!==HOST)||
      (stage==='TOKEN'&&!data.id_token))
      throw problem(stage,'HTTP 200 FORMAT','响应缺少必要字段，请核对网络与客户端权限。');
    return data;
  }};
}

// Public reads only, identical network path to login. No test authorization code,
// cookies, registered client, account metadata, raw stack or model request.
export async function checkLoginNetwork(fetcher=globalThis.fetch) {
  const results=await Promise.all([[DISCOVERY,'OIDC'],[KEYS,'JWKS']].map(async ([url,stage])=>{
    try{
      const data=await (await loginRequest(fetcher,url)).json();
      if(stage==='OIDC'&&(data.jwks_uri!==KEYS||data.token_endpoint!==TOKEN))
        throw problem(stage,'HTTP 200 CONFIG','官方配置与本版地址不一致，请核对客户端版本。');
      if(stage==='JWKS'&&!data.keys.some(k=>k?.kty==='RSA'&&k.kid&&k.n&&k.e))
        throw problem(stage,'HTTP 200 FORMAT','未获取到可用的公钥。');
      return {ok:true,message:'〔'+stage+' HTTP 200〕'+names[stage]+'成功。'};
    }catch(err){
      return {ok:false,message:err?.safe===true?err.message:'〔'+stage+' CHECK〕检测未完成。'};
    }
  }));
  return {ok:results.every(r=>r.ok),results};
}
