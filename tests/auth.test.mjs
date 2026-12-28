// No traffic to external hosts. The registered loopback listener is exercised over real local HTTP.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createChatGPT } from '../service/chatgpt.mjs';

const issuer = 'https://auth.openai.com';
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), alg: 'RS256', use: 'sig', kid: 'demo' };
const b64 = data => Buffer.from(JSON.stringify(data)).toString('base64url');
const scope = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
function mock(t) {
  const dir = mkdtempSync(join(tmpdir(), 'mgx-auth-test-'));
  const m = { dir, time: Date.now(), requests: [], claims: {}, auth: null, client: 'oaiapp_demo', scope };
  async function provider(url, init) {
    const form = init.body && Object.fromEntries(init.body);
    if(m.fault?.path && url.endsWith(m.fault.path)) return m.fault.respond();
    m.requests.push({ url, form, redirect: init.redirect });
    if (url === issuer + '/.well-known/jwks.json') return Response.json({ keys: [jwk] });
    if (url === issuer + '/.well-known/openid-configuration')
      return Response.json({ issuer, revocation_endpoint: m.revocationURL || issuer + '/api/accounts/oauth/revoke' });
    if (url === issuer + '/api/accounts/oauth/revoke') return new Response(null, { status: m.revokeError || 200 });
    if (url !== issuer + '/api/accounts/oauth/token') throw Error('unexpected provider URL');
    if (m.error) return Response.json({ error: m.error, error_description: 'secret_provider_diagnostic' }, { status: 400 });
    if (form.grant_type === 'refresh_token') {
      return Response.json({ access_token: 'secret_access_2', refresh_token: 'secret_refresh_2',
        expires_in: 3600, scope: m.refreshScope, token_type: 'Bearer' });
    }
    if (m.beforeCode) await m.beforeCode();
    const now = Math.floor(m.time / 1000);
    const header = { alg: m.alg || 'RS256', kid: 'demo' };
    const claims = { iss: issuer, aud: form.client_id, sub: 'secret_subject', nonce: m.params.get('nonce'),
      iat: now, exp: now + 3600, ...m.claims };
    const data = b64(header) + '.' + b64(claims);
    const signature = sign('RSA-SHA256', Buffer.from(data + (m.corrupt ? '.' : '')), privateKey);
    return Response.json({ id_token: data + '.' + signature.toString('base64url'), token_type: 'Bearer', scope: m.scope,
      expires_in: 3600, access_token: 'secret_access', refresh_token: 'secret_refresh' });
  }
  m.create = () => createChatGPT({ dir, fetch: provider, now: () => m.time });
  m.auth = m.create();
  m.begin = async options => {
    const u = new URL(await m.auth.start(options));
    assert.equal(u.origin + u.pathname, issuer + '/api/accounts/authorize');
    return m.params = u.searchParams;
  };
  m.callback = async (patch = {}) => {
    const uri = new URL(m.params.get('redirect_uri'));
    assert.equal(uri.hostname, '127.0.0.1');
    assert.equal(uri.pathname, '/auth/callback');
    uri.search = new URLSearchParams({ state: m.params.get('state'), code: 'secret_code', scope,
      ...(m.params.get('client_id') === 'dynamic_agent_client' && { client_id: m.client }), ...patch });
    const res = await fetch(uri);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    m.callbackText=await res.text();assert.doesNotMatch(m.callbackText, /secret_/);
    return res.status;
  };
  t.after(async () => {
    await m.auth.logout();
    rmSync(dir, { recursive: true, force: true });
  });
  return m;
}

test('dynamic registration, loopback state, PKCE, logout, then reuse after restart', async t => {
  const m = mock(t);
  const params = await m.begin();
  assert.ok(m.auth.status().pending);
  assert.equal(params.get('scope'), scope);
  assert.equal(params.get('resource'), 'https://api.openai.com/v1');
  assert.equal(params.get('client_id'), 'dynamic_agent_client');
  assert.match(params.get('ext_agent_host_id'), /^urn:uuid:/);
  assert.equal(params.get('agent_name_hint'), 'MGX-Auto');
  assert.equal(params.get('code_challenge_method'), 'S256');
  assert.equal(await m.callback({ state: 'wrong' }), 400);
  assert.equal(m.requests.length, 0);
  assert.equal(await m.callback(), 200);
  assert.ok(m.auth.status().authorized);
  assert.equal(await m.auth.token(), 'secret_access');
  const form = m.requests[0].form;
  assert.equal(form.grant_type, 'authorization_code');
  assert.equal(form.redirect_uri, params.get('redirect_uri'));
  assert.equal(form.client_id, m.client);
  assert.equal(form.resource, params.get('resource'));
  assert.ok(!form.client_secret);
  assert.equal(createHash('sha256').update(form.code_verifier).digest('base64url'), params.get('code_challenge'));
  const file = join(m.dir, 'registrations.json');
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.doesNotMatch(readFileSync(file, 'utf8') + JSON.stringify(m.auth.status()), /secret_|id_token|code_verifier/);
  const { activeId } = m.auth.status();
  await m.auth.logout();
  assert.deepEqual(m.requests.at(-1).form, { token_type_hint: 'refresh_token', token: 'secret_refresh', client_id: m.client });
  assert.ok(m.requests.every(r => r.redirect === 'error'));
  m.auth = m.create();
  assert.equal(m.auth.status().accounts[0].id, activeId);
  await assert.rejects(m.auth.token(), { safe: true });
  const again = await m.begin({ accountId: activeId });
  assert.equal(again.get('client_id'), m.client);
  assert.equal(again.get('ext_agent_host_id'), params.get('ext_agent_host_id'));
  for (const key of ['state', 'nonce', 'code_challenge']) assert.notEqual(again.get(key), params.get(key));
  for (const key of ['agent_name_hint', 'prompt', 'id_token_hint']) assert.ok(!again.has(key));
  assert.equal(await m.callback(), 200);
  assert.equal(m.auth.status().activeId, activeId);
});

test('cancel, wrong client, substitution, and account selection keep active session isolated', async t => {
  const m = mock(t);
  await m.begin();
  assert.equal(await m.callback({ error: 'access_denied' }), 400);
  await m.begin();
  assert.equal(await m.callback({ client_id: 'dynamic_agent_client' }), 400);
  assert.equal(m.requests.length, 0);
  await m.begin();
  assert.equal(await m.callback(), 200);
  const first = m.auth.status().activeId;
  await m.begin();
  assert.equal(await m.callback({ client_id: 'someone_else' }), 400);
  m.claims.sub = 'someone_else';
  await m.begin();
  assert.equal(await m.callback(), 400);
  assert.equal(m.auth.status().activeId, first);
  assert.equal(await m.auth.token(), 'secret_access');
  m.client = 'oaiapp_secondary';
  await m.begin({ accountId: 'new' });
  assert.equal(await m.callback(), 200);
  assert.notEqual(m.auth.status().activeId, first);
  assert.equal(m.auth.status().accounts.length, 2);
});

test('permissions come exclusively from token response, consent is explicit', async t => {
  const m = mock(t);
  m.scope = 'openid profile email';
  await m.begin();
  assert.equal(await m.callback(), 200);
  assert.equal(m.auth.status().connected, true);
  assert.equal(m.auth.status().authorized, false);
  assert.equal(m.auth.status().welcome, false);
  assert.throws(() => m.auth.acknowledge(), { safe: true });
  await assert.rejects(m.auth.token(), /套餐使用权限/);
  m.scope = scope;
  const params = await m.begin({ consent: true });
  assert.equal(params.get('prompt'), 'consent');
  assert.equal(await m.callback(), 200);
  assert.equal(m.auth.status().authorized, true);
  assert.equal(m.auth.status().welcome, true);
  m.refreshScope = 'openid';
  m.time += 3600000;
  await assert.rejects(m.auth.token(), /套餐使用权限/);
  assert.equal(m.auth.status().authorized, false);
});

test('plan usage welcome stays until acknowledged and persists separately for each registration', async t => {
  const m = mock(t);
  assert.equal(m.auth.status().welcome, false);
  await m.begin();
  await m.callback();
  const first = m.auth.status().activeId;
  assert.equal(m.auth.status().welcome, true);
  await m.auth.logout();
  assert.equal(m.auth.status().welcome, false);
  await m.begin();
  await m.callback();
  assert.equal(m.auth.status().welcome, true);
  m.auth.acknowledge();
  m.auth.acknowledge(first);
  assert.equal(m.auth.status().welcome, false);
  await m.auth.logout();
  m.auth = m.create();
  await m.begin({ accountId: first });
  await m.callback();
  assert.equal(m.auth.status().welcome, false);
  m.client = 'oaiapp_new_workspace';
  await m.begin({ accountId: 'new' });
  await m.callback();
  assert.throws(() => m.auth.acknowledge(first), { safe: true });
  assert.equal(m.auth.status().welcome, true);
  m.auth.acknowledge(m.auth.status().activeId);
  assert.equal(m.auth.status().welcome, false);
});

test('reject untrusted issuers, audiences, time, nonce, algorithm and signature', async t => {
  const m = mock(t);
  for (const patch of [{ iss: 'https://example.com' }, { aud: 'other' }, { exp: 1 }, { iat: 1e10 },
    { nonce: '' }, { sub: '' }, { azp: 'other' }]) {
    m.claims = patch;
    await m.begin();
    assert.equal(await m.callback(), 400);
  }
  m.claims = {};
  m.alg = 'none';
  await m.begin();
  assert.equal(await m.callback(), 400);
  m.alg = 'RS256';
  m.corrupt = true;
  await m.begin();
  assert.equal(await m.callback(), 400);
  assert.equal(m.auth.status().accounts.length, 0);
});

test('serialized rotating refresh, transient failure, terminal grant and local logout', async t => {
  const m = mock(t);
  await m.begin();
  await m.callback();
  m.time += 3600000;
  m.error = 'temporarily_unavailable';
  await assert.rejects(m.auth.token(), { safe: true });
  assert.ok(m.auth.status().connected);
  m.error = null;
  const before = m.requests.length;
  const tokens = await Promise.all([m.auth.token(), m.auth.token()]);
  assert.deepEqual(tokens, ['secret_access_2', 'secret_access_2']);
  assert.equal(m.requests.length - before, 1);
  assert.deepEqual(m.requests.at(-1).form, { grant_type: 'refresh_token', client_id: m.client,
    refresh_token: 'secret_refresh', resource: 'https://api.openai.com/v1' });
  m.time += 3600000;
  m.error = 'invalid_grant';
  await assert.rejects(m.auth.token(), /登录/);
  assert.equal(m.requests.at(-1).form.refresh_token, 'secret_refresh_2');
  assert.equal(m.auth.status().connected, false);
  assert.doesNotMatch(JSON.stringify(m.auth.status()), /secret_/);
});

test('revocation retry and discovery origin guard', async t => {
  const m = mock(t);
  await m.begin();
  await m.callback();
  m.revokeError = 503;
  await m.auth.logout();
  assert.equal(m.requests.filter(r => r.url.endsWith('/revoke')).length, 2);
  assert.match(m.auth.status().message, /远程撤销/);
  await m.begin();
  await m.callback();
  m.revocationURL = 'https://example.invalid/revoke';
  await m.auth.logout();
  assert.equal(m.requests.filter(r => r.url.endsWith('/revoke')).length, 2);
  assert.equal(m.auth.status().connected, false);
});

test('invalid_grant retries the issued client with a fresh attempt', async t => {
  const m = mock(t);
  m.error = 'invalid_grant';
  const first = await m.begin();
  assert.equal(await m.callback(), 400);
  assert.equal(m.auth.status().accounts.length, 0);
  m.error = null;
  const retry = await m.begin();
  assert.equal(retry.get('client_id'), m.client);
  assert.notEqual(retry.get('state'), first.get('state'));
  assert.equal(await m.callback({ code: 'secret_new_code' }), 200);
  assert.ok(m.auth.status().authorized);
});

test('logout wins over a late authorization-code response and concurrent starts', async t => {
  const m = mock(t);
  const first = assert.rejects(m.auth.start(), { safe: true });
  await m.begin();
  await first;
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  m.beforeCode = () => { started.resolve(); return finish.promise; };
  const callback = m.callback();
  await started.promise;
  await m.auth.logout();
  finish.resolve();
  assert.equal(await callback, 400);
  assert.equal(m.auth.status().connected, false);
  assert.equal(m.auth.status().pending, false);
  assert.equal(m.auth.status().accounts.length, 0);
});

test('authorization failures identify the stage and redact private data',async t=>{
 const m=mock(t)
 const fake=async()=>new Response('<html>secret_private</html>',{status:403,headers:{'Content-Type':'text/html'}})
 for(const [path,stage] of [['/api/accounts/oauth/token','TOKEN'],['/.well-known/jwks.json','JWKS']]){
  for(const [code,respond] of [
    ['HTTP 403 HTML',fake],['HTTP 407 OTHER',()=>new Response(null,{status:407})],
    ['HTTP 429 JSON',()=>Response.json({error:'secret_excluded',message:'secret_private'},{status:429})],
    ['HTTP 503 JSON',()=>Response.json({error:{code:'secret_unknown'}},{status:503})],
    ['HTTP 200 HTML FORMAT',()=>new Response('<html>secret_private</html>',{headers:{'Content-Type':'text/html'}})],
    ['DNS',()=>{throw Object.assign(new Error('secret_host'),{cause:{code:'ENOTFOUND'}})}],
    ['TLS',()=>{throw Object.assign(new Error('secret_host'),{cause:{code:'UNABLE_TO_VERIFY_LEAF_SIGNATURE'}})}],
    ['TIMEOUT',()=>{throw new DOMException('secret_proxy','TimeoutError')}],
  ]){
    m.fault={path,respond}
    await m.begin()
    assert.equal(await m.callback(),400)
    const tag='〔'+stage+' '+code+'〕'
    assert(m.callbackText.startsWith(tag),m.callbackText)
    assert(m.auth.status().message.startsWith(tag))
    assert(!m.auth.status().connected)
    assert.doesNotMatch(JSON.stringify(m.auth.status()),/secret_|oaiapp_demo|code_verifier/)
  }
 }
 m.fault=null;await m.begin();assert.equal(await m.callback(),200)
 assert.equal(m.auth.status().authorized,true)
})
