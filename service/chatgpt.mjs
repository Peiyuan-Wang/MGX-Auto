// Local personal / open-source client. Protocol: https://developers.openai.com/siwc/token-sharing-open-source/sign-in
// Only host + verified account/client mappings survive process exit. OAuth tokens stay in this process.
import { createHash, createPublicKey, randomBytes, randomUUID, timingSafeEqual, verify } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { loginRequest, KEYS, TOKEN, DISCOVERY } from './login-diagnostics.mjs';

const issuer = 'https://auth.openai.com';
const resource = 'https://api.openai.com/v1';
const direct = 'chatgpt.tokens.use.direct';
const dynamic = 'dynamic_agent_client';
const usageUrl = 'https://chatgpt.com/settings/usage';
const needLogin = '请重新使用 ChatGPT 登录。';
const noPermission = '已登录，尚未获得 ChatGPT 套餐使用权限。请明确授权后再使用。';
const invalidID = 'ChatGPT 身份验证失败，请检查系统时间和所选账号后再登录。';
const failure = message => Object.assign(new Error(message), { safe: true });
function check(condition, message = invalidID) { if (!condition) throw failure(message); }
function safe(error, fallback) { return error?.safe === true ? error : failure(fallback); }
const hash = value => createHash('sha256').update(value).digest('base64url');
const random = (n = 32) => randomBytes(n).toString('base64url');
const matches = (a, b) => typeof a === 'string' && typeof b === 'string' &&
  Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const validClient = id => typeof id === 'string' && /^[A-Za-z0-9._~-]{1,512}$/.test(id) && id !== dynamic;
const validToken = value => typeof value === 'string' && /^[\x21-\x7e]+$/.test(value);
const decode = part => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

async function verifyID(jwt, client, nonce, now, request, refresh = false) {
  check(typeof jwt === 'string' && jwt.length < 65536);
  const parts = jwt.split('.');
  check(parts.length === 3 && parts.every(p => /^[\w-]+$/.test(p)));
  const header = decode(parts[0]);
  check(header.alg === 'RS256' && typeof header.kid === 'string' && header.kid && !header.crit);
  // Never follow jku/x5u URLs supplied by a token.
  const jwks = await (await request(KEYS)).json();
  const keys = jwks.keys.filter(k => k.kid === header.kid);
  const k = keys[0];
  check(keys.length === 1 && k.kty === 'RSA' && (!k.use || k.use === 'sig') &&
    (!k.alg || k.alg === 'RS256') && (!k.key_ops || k.key_ops.includes('verify')));
  const key = createPublicKey({ key: k, format: 'jwk' });
  check(key.asymmetricKeyDetails.modulusLength >= 2048 && verify('RSA-SHA256',
    Buffer.from(parts[0] + '.' + parts[1]), key, Buffer.from(parts[2], 'base64url')));
  const claims = decode(parts[1]);
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const time = now() / 1000;
  check(claims.iss === issuer && audiences.includes(client) &&
    ((audiences.length === 1 && claims.azp === undefined) || claims.azp === client) &&
    Number.isFinite(claims.exp) && claims.exp > time && Number.isFinite(claims.iat) &&
    claims.iat <= time + 30 && claims.iat < claims.exp &&
    (claims.nbf === undefined || (Number.isFinite(claims.nbf) && claims.nbf <= time + 30)) &&
    typeof claims.sub === 'string' && claims.sub.trim() &&
    ((refresh && claims.nonce === undefined) || matches(claims.nonce, nonce)));
  return hash(claims.sub);
}

function reply(res, code, text) {
  res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff', Connection: 'close' });
  res.end(text);
}

export function createChatGPT({ dir = join(homedir(), '.config', 'mgx-auto'), fetch = globalThis.fetch, now = Date.now } = {}) {
  const file = join(dir, 'registrations.json');
  let registry, session, pending, retryClient, message = '';
  function load() {
    if (registry) return registry;
    try {
      const data = JSON.parse(readFileSync(file, 'utf8'));
      check(/^urn:uuid:[a-f0-9-]{36}$/.test(data.host) && Array.isArray(data.accounts) &&
        data.accounts.every(a => validClient(a.client) && /^[a-f0-9-]{36}$/.test(a.id) &&
          /^[\w-]{43}$/.test(a.subject) && /^ChatGPT #\d+$/.test(a.label)), '账号记录格式有误。');
      registry = data;
    } catch (err) {
      if (err.code !== 'ENOENT') throw failure('读取本机 ChatGPT 账号记录失败，请检查文件格式和权限。');
    }
    return registry;
  }
  function save(data) {
    const tmp = file + '.' + randomUUID();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(tmp, JSON.stringify(data), { flag: 'wx', mode: 0o600 });
    renameSync(tmp, file);
    registry = data;
  }
  const request = (url, form) => loginRequest(fetch, url, form);
  async function exchange(client, form) {
    return (await request(TOKEN, { client_id: client, resource, ...form })).json();
  }
  async function revoke(s) {
    if (!s?.refresh) return true;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const discovery = await (await request(DISCOVERY)).json();
        const url = new URL(discovery.revocation_endpoint);
        if (discovery.issuer !== issuer || url.origin !== issuer || url.username || url.password) return false;
        await request(url.href, { token_type_hint: 'refresh_token', token: s.refresh, client_id: s.account.client });
        return true;
      } catch (err) {
        if (err.retry === false || attempt) return false;
        await delay(350);
      }
    }
  }
  function credentials(data, account, nonce, previous) {
    const scopes = data.scope === undefined && previous ? previous.scopes :
      (typeof data.scope === 'string' ? data.scope.split(/\s+/) : []);
    const granted = scopes.includes(direct);
    if (granted) check(validToken(data.access_token) && /^bearer$/i.test(data.token_type) &&
      Number.isFinite(data.expires_in) && data.expires_in > 0, 'ChatGPT 未返回可用的访问凭证。');
    return { account, nonce, scopes, access: granted ? data.access_token : null,
      refresh: validToken(data.refresh_token) ? data.refresh_token : null,
      expires: now() + (granted ? data.expires_in * 1000 : 0), earliest: Number(data.earliest_refresh_at) * 1000 || 0 };
  }
  function status() {
    let saved;
    try { saved = load(); } catch (err) { message = err.message; }
    const authorized = !!(session?.access && (session.refresh || session.expires > now()));
    return { connected: !!session, authorized, welcome: authorized && !pending && session.account.welcomed !== true,
      pending: !!pending, message, label: session?.account.label || '', activeId: session?.account.id || '',
      accounts: saved?.accounts.map(({ id, label }) => ({ id, label })) || [], usageUrl };
  }
  function acknowledge(accountId) {
    const current = status();
    check(current.authorized && !pending && (accountId === undefined || current.activeId === accountId),
      '请确认当前登录账号及套餐授权状态。');
    if (!current.welcome) return;
    const account = { ...session.account, welcomed: true };
    try {
      save({ ...registry, accounts: registry.accounts.map(item => item.id === account.id ? account : item) });
      session.account = account;
    } catch { throw failure('无法保存确认记录，请检查本机配置目录权限。'); }
  }
  function stop(a) {
    clearTimeout(a.timer);
    if (a.server?.listening) a.server.close();
    if (pending === a) pending = null;
  }
  async function callback(a, req, res) {
    let url;
    try { url = new URL(req.url, a.redirect); } catch {}
    if (!url || req.method !== 'GET' || req.headers.host !== a.host || url.host !== a.host ||
        url.pathname !== '/auth/callback' || pending !== a || a.used)
      return reply(res, 404, '此登录链接已失效。');
    const q = url.searchParams;
    if (q.getAll('state').length !== 1 || !matches(q.get('state'), a.state))
      return reply(res, 400, '登录状态不匹配。');
    a.used = true;
    try {
      check(!q.has('error'), q.get('error') === 'access_denied' ? '已取消 ChatGPT 授权。' : 'ChatGPT 授权未完成。');
      const client = q.get('client_id') ?? a.selected?.client;
      check(q.getAll('code').length === 1 && q.get('code') && q.getAll('client_id').length <= 1 &&
        validClient(client) && (!a.selected || a.selected.client === client) &&
        (!q.has('iss') || (q.getAll('iss').length === 1 && q.get('iss') === issuer)));
      let data;
      try {
        data = await exchange(client, { grant_type: 'authorization_code', code: q.get('code'),
          code_verifier: a.verifier, redirect_uri: a.redirect });
      } catch (err) {
        // Retry a failed initial code exchange with its issued client ID, never the same code.
        // Keep the ID ephemeral and separate from verified registrations until authentication succeeds.
        if (pending === a && !a.selected?.subject && err.invalidGrant) retryClient = client;
        throw err;
      }
      const subject = await verifyID(data.id_token, client, a.nonce, now, request);
      const known = registry.accounts.find(item => item.client === client);
      check(!known || known.subject === subject);
      const account = known || { id: randomUUID(), label: 'ChatGPT #' + (registry.accounts.length + 1), client, subject };
      const next = credentials(data, account, a.nonce);
      if (pending !== a) {
        void revoke(next);
        return reply(res, 400, '登录请求已取消。');
      }
      save({ host: registry.host, accounts: known ? registry.accounts : registry.accounts.concat(account), last: account.id });
      const previous = session;
      session = next;
      retryClient = undefined;
      message = next.access ? '已登录，将使用 ChatGPT 套餐。' : noPermission;
      if (previous?.refresh && previous.refresh !== next.refresh) void revoke(previous);
      reply(res, 200, message + ' 请关闭此页，返回 MGX-Auto。');
    } catch (err) {
      const error = safe(err, '登录失败，请检查网络和本机配置目录权限后再试。');
      if (pending === a) message = error.message;
      reply(res, 400, error.message + '\n请关闭本页并返回 MGX-Auto。反馈问题时只发〔〕内的诊断信息，勿分享浏览器地址栏。');
    } finally { stop(a); }
  }
  async function start({ accountId, consent } = {}) {
    const a = { state: random(), nonce: random(), verifier: random(64) };
    try {
      if (!load()) save({ host: 'urn:uuid:' + randomUUID(), accounts: [] });
      const id = accountId || (!retryClient && registry.last);
      a.selected = registry.accounts.find(item => item.id === id);
      check(!id || id === 'new' || a.selected, '没有找到此 ChatGPT 账号。');
      if (!id && retryClient) a.selected = { client: retryClient };
      if (id) retryClient = undefined;
      if (pending) stop(pending);
      pending = a;
      a.server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, (req, res) => callback(a, req, res));
      await new Promise((resolve, reject) => {
        a.server.once('error', reject);
        a.server.listen(0, '127.0.0.1', resolve);
      });
      if (pending !== a) { stop(a); throw failure('登录请求已取消。'); }
      a.server.unref();
      a.host = '127.0.0.1:' + a.server.address().port;
      a.redirect = 'http://' + a.host + '/auth/callback';
      a.timer = setTimeout(() => {
        if (pending === a) { message = '登录已超时，请重新登录。'; stop(a); }
      }, 10 * 60 * 1000).unref();
      const params = new URLSearchParams({ client_id: a.selected?.client || dynamic,
        ...(!a.selected && { agent_name_hint: 'MGX-Auto' }), ext_agent_host_id: registry.host,
        response_type: 'code', redirect_uri: a.redirect, resource, scope: 'openid profile email offline_access resource.invoke ' + direct,
        state: a.state, nonce: a.nonce, code_challenge_method: 'S256', code_challenge: hash(a.verifier),
        ...(consent === true && { prompt: 'consent' }) });
      message = '请在浏览器完成 ChatGPT 授权。';
      return issuer + '/api/accounts/authorize?' + params;
    } catch (err) {
      if (pending === a) stop(a);
      throw safe(err, '无法创建登录回调，请检查本机配置目录和回环端口权限。');
    }
  }
  async function renew(s) {
    try {
      const data = await exchange(s.account.client, { grant_type: 'refresh_token', refresh_token: s.refresh });
      if (data.id_token !== undefined)
        check(await verifyID(data.id_token, s.account.client, s.nonce, now, request, true) === s.account.subject);
      const next = credentials(data, s.account, s.nonce, s);
      if (session !== s) { void revoke(next); throw failure(needLogin); }
      session = next;
      if (!next.access) { message = noPermission; throw failure(noPermission); }
      return next.access;
    } catch (err) {
      if (err.terminal && session === s) { session = null; message = needLogin; }
      throw safe(err, '无法刷新 ChatGPT 授权，请稍后再试。');
    } finally { s.renewing = null; }
  }
  async function token() {
    const s = session;
    check(s, needLogin);
    check(s.access, noPermission);
    if (s.refresh && now() >= Math.max(s.earliest, s.expires - 60000)) return s.renewing ??= renew(s);
    check(s.expires > now(), needLogin);
    return s.access;
  }
  async function logout() {
    if (pending) stop(pending);
    retryClient = undefined;
    const old = session;
    session = null;
    message = '已在本机退出。';
    if (!(await revoke(old)) && !session && !pending)
      message = '已在本机退出，未能确认远程撤销。请在 ChatGPT 设置中断开此应用。';
  }
  return { start, status, token, logout, acknowledge };
}
