// Bee Auto Post backend (Cloudflare Worker).
// Holds the TikTok client secret and users' tokens; the web page never sees them.
// Secrets (set with `wrangler secret put`): TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET, APP_PASSWORD
// KV binding: STORE

const TT_AUTH = 'https://www.tiktok.com/v2/auth/authorize/';
const TT_API = 'https://open.tiktokapis.com';
const SCOPES = 'user.info.basic,video.upload,video.publish';

export default {
  async fetch(req, env) {
    const cors = corsHeaders(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    try {
      const res = await route(req, env);
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    } catch (e) {
      const status = e.status || 500;
      return new Response(JSON.stringify({ error: e.code || 'server_error', message: e.message }), {
        status, headers: { 'Content-Type': 'application/json', ...cors },
      });
    }
  },
};

function corsHeaders(req, env) {
  const origin = req.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim());
  return {
    'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : allowed[0] || '',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,X-App-Password,X-Content-Range,X-Publish-Id,X-Video-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

class HttpError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

async function requirePassword(req, env) {
  const given = req.headers.get('X-App-Password') || '';
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(given)),
    crypto.subtle.digest('SHA-256', enc.encode(env.APP_PASSWORD || '')),
  ]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = env.APP_PASSWORD ? 0 : 1;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  if (diff) throw new HttpError(401, 'bad_password', 'Wrong app password');
}

async function route(req, env) {
  const url = new URL(req.url);
  const p = url.pathname;

  if (p === '/health') return json({ ok: true });

  // Called by callback.html; the one-time `state` proves the login was started from the app.
  if (p === '/auth/callback' && req.method === 'POST') return authCallback(req, env);

  await requirePassword(req, env);

  if (p === '/auth/start' && req.method === 'POST') return authStart(env);
  if (p === '/accounts' && req.method === 'GET') return listAccounts(env);
  if (p === '/accounts/remove' && req.method === 'POST') return removeAccount(req, env);
  if (p === '/creator-info' && req.method === 'POST') return creatorInfo(req, env);
  if (p === '/publish/init' && req.method === 'POST') return publishInit(req, env);
  if (p === '/publish/chunk' && req.method === 'POST') return publishChunk(req, env);
  if (p === '/publish/status' && req.method === 'POST') return publishStatus(req, env);
  throw new HttpError(404, 'not_found');
}

// ---------- Login ----------

async function authStart(env) {
  const state = crypto.randomUUID().replace(/-/g, '');
  await env.STORE.put('state:' + state, '1', { expirationTtl: 600 });
  const q = new URLSearchParams({
    client_key: env.TIKTOK_CLIENT_KEY,
    response_type: 'code',
    scope: SCOPES,
    redirect_uri: env.REDIRECT_URI,
    state,
    disable_auto_auth: '1',
  });
  return json({ url: TT_AUTH + '?' + q });
}

async function authCallback(req, env) {
  const { code, state } = await req.json();
  if (!code || !state) throw new HttpError(400, 'missing_code');
  const ok = await env.STORE.get('state:' + state);
  if (!ok) throw new HttpError(400, 'bad_state', 'Login link expired or was not started from the app. Try again.');
  await env.STORE.delete('state:' + state);

  const tok = await tokenRequest(env, {
    code, grant_type: 'authorization_code', redirect_uri: env.REDIRECT_URI,
  });
  const info = await ttFetch(env, tok.access_token, '/v2/user/info/?fields=open_id,display_name,avatar_url', null, 'GET');
  const user = info.data && info.data.user || {};
  await saveAccount(env, tok, { display_name: user.display_name || '', avatar_url: user.avatar_url || '' });
  return json({ ok: true, display_name: user.display_name || '' });
}

async function tokenRequest(env, params) {
  const body = new URLSearchParams({
    client_key: env.TIKTOK_CLIENT_KEY, client_secret: env.TIKTOK_CLIENT_SECRET, ...params,
  });
  const r = await fetch(TT_API + '/v2/oauth/token/', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body,
  });
  const d = await r.json();
  if (!r.ok || d.error) throw new HttpError(400, d.error || 'token_error', d.error_description || 'TikTok token request failed');
  return d;
}

async function saveAccount(env, tok, profile) {
  const prev = JSON.parse(await env.STORE.get('acct:' + tok.open_id) || '{}');
  const now = Date.now();
  const acct = {
    ...prev, ...profile,
    open_id: tok.open_id,
    scope: tok.scope,
    access_token: tok.access_token,
    access_expires: now + (tok.expires_in - 120) * 1000,
    refresh_token: tok.refresh_token,
    refresh_expires: now + tok.refresh_expires_in * 1000,
  };
  await env.STORE.put('acct:' + tok.open_id, JSON.stringify(acct));
  return acct;
}

async function getAccount(env, openId) {
  const raw = await env.STORE.get('acct:' + openId);
  if (!raw) throw new HttpError(404, 'no_account', 'This TikTok account is not connected. Connect it again.');
  let acct = JSON.parse(raw);
  if (Date.now() >= acct.access_expires) {
    if (Date.now() >= acct.refresh_expires) throw new HttpError(401, 'login_expired', 'TikTok login expired. Connect the account again.');
    const tok = await tokenRequest(env, { grant_type: 'refresh_token', refresh_token: acct.refresh_token });
    acct = await saveAccount(env, tok, {});
  }
  return acct;
}

async function listAccounts(env) {
  const list = await env.STORE.list({ prefix: 'acct:' });
  const out = [];
  for (const k of list.keys) {
    const a = JSON.parse(await env.STORE.get(k.name));
    out.push({ open_id: a.open_id, display_name: a.display_name, avatar_url: a.avatar_url, login_expires: a.refresh_expires });
  }
  return json({ accounts: out });
}

async function removeAccount(req, env) {
  const { open_id } = await req.json();
  const raw = await env.STORE.get('acct:' + open_id);
  if (raw) {
    const a = JSON.parse(raw);
    // Best effort: tell TikTok to revoke, then forget the tokens.
    await fetch(TT_API + '/v2/oauth/revoke/', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_key: env.TIKTOK_CLIENT_KEY, client_secret: env.TIKTOK_CLIENT_SECRET, token: a.access_token }),
    }).catch(() => {});
    await env.STORE.delete('acct:' + open_id);
  }
  return json({ ok: true });
}

// ---------- Posting ----------

async function ttFetch(env, token, path, body, method = 'POST') {
  const r = await fetch(TT_API + path, {
    method,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json; charset=UTF-8' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const d = await r.json().catch(() => ({}));
  const err = d.error || {};
  if (!r.ok || (err.code && err.code !== 'ok')) throw new HttpError(r.ok ? 400 : r.status, err.code || 'tiktok_error', err.message || 'TikTok request failed');
  return d;
}

async function creatorInfo(req, env) {
  const { open_id } = await req.json();
  const acct = await getAccount(env, open_id);
  const d = await ttFetch(env, acct.access_token, '/v2/post/publish/creator_info/query/', {});
  return json(d.data);
}

async function publishInit(req, env) {
  const { open_id, post_info, video_size, chunk_size, total_chunk_count } = await req.json();
  const acct = await getAccount(env, open_id);
  const d = await ttFetch(env, acct.access_token, '/v2/post/publish/video/init/', {
    post_info,
    source_info: { source: 'FILE_UPLOAD', video_size, chunk_size, total_chunk_count },
  });
  const { publish_id, upload_url } = d.data;
  await env.STORE.put('upload:' + publish_id, JSON.stringify({ upload_url, open_id }), { expirationTtl: 3600 });
  return json({ publish_id });
}

// The page sends each chunk here and the worker forwards it to TikTok's upload URL.
async function publishChunk(req, env) {
  const publishId = req.headers.get('X-Publish-Id');
  const range = req.headers.get('X-Content-Range');
  const type = req.headers.get('X-Video-Type') || 'video/mp4';
  const len = req.headers.get('Content-Length');
  const job = JSON.parse(await env.STORE.get('upload:' + publishId) || 'null');
  if (!job) throw new HttpError(404, 'upload_expired', 'Upload expired. Start the post again.');
  const r = await fetch(job.upload_url, {
    method: 'PUT',
    headers: { 'Content-Type': type, 'Content-Range': range, ...(len ? { 'Content-Length': len } : {}) },
    body: req.body,
  });
  if (r.status !== 201 && r.status !== 206) {
    const text = await r.text().catch(() => '');
    throw new HttpError(502, 'upload_failed', `TikTok upload returned ${r.status} ${text.slice(0, 200)}`);
  }
  return json({ status: r.status, range: r.headers.get('Content-Range') });
}

async function publishStatus(req, env) {
  const { open_id, publish_id } = await req.json();
  const acct = await getAccount(env, open_id);
  const d = await ttFetch(env, acct.access_token, '/v2/post/publish/status/fetch/', { publish_id });
  return json(d.data);
}
