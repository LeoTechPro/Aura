import { ISSUER, digest, randomToken, validBotId, verifyMiniData, verifyTelegramIdToken, type Session } from './verification';

export interface AuthEnv {
  DB: D1Database;
  APP_ORIGIN?: string;
  TELEGRAM_BOT_ID?: string;
  TELEGRAM_CLIENT_ID?: string;
  TELEGRAM_CLIENT_SECRET?: string;
}
const SESSION_COOKIE = '__Host-aura_session';
const FLOW_COOKIE = '__Host-aura_oidc';
const SESSION_TTL = 86_400;
const FLOW_TTL = 600;
const currentTime = () => Math.floor(Date.now() / 1000);
const baseHeaders = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
const cookie = (name: string, value: string, age: number) => `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}`;
function cookieValue(req: Request, name: string): string | null {
  const values = (req.headers.get('Cookie') ?? '').split(';').map(v => v.trim()).filter(v => v.startsWith(`${name}=`)).map(v => v.slice(name.length + 1));
  return values.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(values[0]) ? values[0] : null;
}
function appOrigin(env: AuthEnv): string | null {
  try {
    const url = new URL(env.APP_ORIGIN ?? '');
    return url.protocol === 'https:' && url.origin === env.APP_ORIGIN ? url.origin : null;
  } catch { return null; }
}
export function sameOrigin(req: Request, env: AuthEnv): boolean {
  const origin = appOrigin(env);
  return origin !== null && new URL(req.url).origin === origin && req.headers.get('Origin') === origin;
}
function hasConfig(req: Request, env: AuthEnv): boolean {
  return !!env.DB && validBotId(env.TELEGRAM_BOT_ID) && appOrigin(env) === new URL(req.url).origin;
}
function hasOidcConfig(env: AuthEnv): boolean {
  return validBotId(env.TELEGRAM_CLIENT_ID) && env.TELEGRAM_CLIENT_ID === env.TELEGRAM_BOT_ID && typeof env.TELEGRAM_CLIENT_SECRET === 'string' && !!env.TELEGRAM_CLIENT_SECRET.trim() && !/[\r\n]/.test(env.TELEGRAM_CLIENT_SECRET);
}
function reply(body: unknown, status: number, cookies: string[] = []): Response {
  const headers = new Headers({ ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8' });
  for (const value of cookies) headers.append('Set-Cookie', value);
  return new Response(JSON.stringify(body), { status, headers });
}
function error(code: string, status: number, cookies: string[] = []): Response {
  return reply({ error: { code, message: code === 'AUTH_UNAVAILABLE' ? 'Authentication unavailable.' : 'Authentication request rejected.' } }, status, cookies);
}
function redirect(location: string, cookies: string[]): Response {
  const headers = new Headers({ ...baseHeaders, Location: location });
  for (const value of cookies) headers.append('Set-Cookie', value);
  return new Response(null, { status: 303, headers });
}
export function safeReturnPath(input: string | null, origin: string): string {
  if (!input || input.length > 4096 || !input.startsWith('/') || input.startsWith('//') || /[\\\u0000-\u0020\u007f]/.test(input)) return '/';
  try {
    const parsed = new URL(input, origin);
    // Do not decode query values: the OAuth authorize route has its own redirect validation.
    const decodedPath = decodeURIComponent(parsed.pathname);
    if (parsed.origin !== origin || decodedPath.startsWith('//') || /[\\\u0000-\u0020\u007f]/.test(decodedPath) || decodedPath.startsWith('/auth/')) return '/';
    return parsed.pathname + parsed.search + parsed.hash;
  } catch { return '/'; }
}

export async function getSession(req: Request, env: AuthEnv): Promise<Session | null> {
  if (!hasConfig(req, env)) return null;
  const token = cookieValue(req, SESSION_COOKIE);
  if (!token) return null;
  const row = await env.DB.prepare('SELECT user_id, telegram_id FROM auth_sessions WHERE token_hash = ? AND expires_at > ?').bind(await digest(token), currentTime()).first<{ user_id: string; telegram_id: string }>();
  return row && row.user_id === `tg:${row.telegram_id}` && validBotId(row.telegram_id) ? { userId: row.user_id, telegramId: row.telegram_id } : null;
}
async function mintSession(req: Request, env: AuthEnv, identity: Session): Promise<string> {
  const token = randomToken();
  const now = currentTime();
  const statements = [env.DB.prepare('DELETE FROM auth_sessions WHERE expires_at <= ?').bind(now)];
  const previous = cookieValue(req, SESSION_COOKIE);
  if (previous) statements.push(env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').bind(await digest(previous)));
  statements.push(env.DB.prepare('INSERT INTO auth_sessions (token_hash, user_id, telegram_id, expires_at) VALUES (?, ?, ?, ?)').bind(await digest(token), identity.userId, identity.telegramId, now + SESSION_TTL));
  await env.DB.batch(statements);
  return cookie(SESSION_COOKIE, token, SESSION_TTL);
}
async function begin(req: Request, env: AuthEnv): Promise<Response> {
  if (!hasOidcConfig(env)) return error('AUTH_UNAVAILABLE', 503);
  const origin = appOrigin(env)!;
  const state = randomToken();
  const browser = randomToken();
  const nonce = randomToken();
  const verifier = randomToken();
  const now = currentTime();
  const returnTo = safeReturnPath(new URL(req.url).searchParams.get('returnTo'), origin);
  const statements = [env.DB.prepare('DELETE FROM auth_oidc_flows WHERE expires_at <= ?').bind(now)];
  const old = cookieValue(req, FLOW_COOKIE);
  if (old) statements.push(env.DB.prepare('DELETE FROM auth_oidc_flows WHERE browser_hash = ?').bind(await digest(old)));
  statements.push(env.DB.prepare('INSERT INTO auth_oidc_flows (state_hash, browser_hash, verifier, nonce, return_to, expires_at) VALUES (?, ?, ?, ?, ?, ?)').bind(await digest(state), await digest(browser), verifier, nonce, returnTo, now + FLOW_TTL));
  await env.DB.batch(statements);
  const target = new URL(`${ISSUER}/auth`);
  target.search = new URLSearchParams({ client_id: env.TELEGRAM_CLIENT_ID!, redirect_uri: `${origin}/auth/callback`, response_type: 'code', scope: 'openid profile', state, nonce, code_challenge: await digest(verifier), code_challenge_method: 'S256' }).toString();
  return redirect(target.href, [cookie(FLOW_COOKIE, browser, FLOW_TTL)]);
}
async function callback(req: Request, env: AuthEnv): Promise<Response> {
  const cleared = cookie(FLOW_COOKIE, '', 0);
  if (!hasOidcConfig(env)) return error('AUTH_UNAVAILABLE', 503, [cleared]);
  const params = new URL(req.url).searchParams;
  const state = params.get('state');
  const browser = cookieValue(req, FLOW_COOKIE);
  if (!state || !/^[A-Za-z0-9_-]{43}$/.test(state) || params.getAll('state').length !== 1 || !browser) return error('AUTH_INVALID', 401, [cleared]);
  const flow = await env.DB.prepare('DELETE FROM auth_oidc_flows WHERE state_hash = ? AND browser_hash = ? AND expires_at > ? RETURNING verifier, nonce, return_to').bind(await digest(state), await digest(browser), currentTime()).first<{ verifier: string; nonce: string; return_to: string }>();
  const code = params.get('code');
  if (!flow || params.has('error') || !code || code.length > 4096 || params.getAll('code').length !== 1) return error('AUTH_INVALID', 401, [cleared]);
  const origin = appOrigin(env)!;
  const response = await fetch(`${ISSUER}/token`, {
    method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${btoa(`${env.TELEGRAM_CLIENT_ID!}:${env.TELEGRAM_CLIENT_SECRET!}`)}` },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: `${origin}/auth/callback`, client_id: env.TELEGRAM_CLIENT_ID!, code_verifier: flow.verifier }),
  });
  if (!response.ok) return error('AUTH_INVALID', 401, [cleared]);
  const tokens: unknown = await response.json();
  if (!tokens || typeof tokens !== 'object' || !('id_token' in tokens) || typeof tokens.id_token !== 'string') return error('AUTH_INVALID', 401, [cleared]);
  const identity = await verifyTelegramIdToken(tokens.id_token, env.TELEGRAM_CLIENT_ID!, flow.nonce);
  if (!identity) return error('AUTH_INVALID', 401, [cleared]);
  return redirect(safeReturnPath(flow.return_to, origin), [cleared, await mintSession(req, env, identity)]);
}
async function readJson(req: Request): Promise<unknown> {
  if (req.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json' || !req.body) return null;
  const reader = req.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let length = 0;
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 16_384) { await reader.cancel(); return null; }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch { return null; }
}
async function mini(req: Request, env: AuthEnv): Promise<Response> {
  const body = await readJson(req);
  if (!body || typeof body !== 'object' || !('initData' in body) || typeof body.initData !== 'string') return error('AUTH_INVALID', 400);
  const verified = await verifyMiniData(body.initData, env.TELEGRAM_BOT_ID!);
  if (!verified) return error('AUTH_INVALID', 401);
  const existing = await getSession(req, env);
  const now = currentTime();
  if (verified.expiresAt <= now) return error('AUTH_INVALID', 401);
  await env.DB.prepare('DELETE FROM auth_init_replays WHERE expires_at <= ?').bind(now).run();
  const consumed = await env.DB.prepare('INSERT OR IGNORE INTO auth_init_replays (assertion_hash, expires_at) VALUES (?, ?)').bind(verified.assertionHash, verified.expiresAt).run();
  // An existing session for this identity can keep using its own current access,
  // but no second session may be minted with a previously accepted assertion.
  if (existing?.userId === verified.session.userId) return reply({ id: existing.userId, telegramId: existing.telegramId }, 200);
  if (consumed.meta.changes !== 1) return error('AUTH_INVALID', 401);
  const sessionCookie = await mintSession(req, env, verified.session);
  return reply({ id: verified.session.userId, telegramId: verified.session.telegramId }, 200, [sessionCookie]);
}
async function logout(req: Request, env: AuthEnv): Promise<Response> {
  const token = cookieValue(req, SESSION_COOKIE);
  const flow = cookieValue(req, FLOW_COOKIE);
  const statements: D1PreparedStatement[] = [];
  if (token) statements.push(env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').bind(await digest(token)));
  if (flow) statements.push(env.DB.prepare('DELETE FROM auth_oidc_flows WHERE browser_hash = ?').bind(await digest(flow)));
  if (statements.length) await env.DB.batch(statements);
  return reply({ ok: true }, 200, [cookie(SESSION_COOKIE, '', 0), cookie(FLOW_COOKIE, '', 0)]);
}
export async function handleAuth(req: Request, env: AuthEnv): Promise<Response | null> {
  const path = new URL(req.url).pathname;
  if (!['/auth/login', '/auth/callback', '/auth/telegram', '/auth/logout'].includes(path)) return null;
  if (!hasConfig(req, env)) return error('AUTH_UNAVAILABLE', 503);
  const expected = path === '/auth/login' || path === '/auth/callback' ? 'GET' : 'POST';
  if (req.method !== expected) return error('METHOD_NOT_ALLOWED', 405);
  if (expected === 'POST' && !sameOrigin(req, env)) return error('CSRF_REJECTED', 403);
  try {
    if (path === '/auth/login') return await begin(req, env);
    if (path === '/auth/callback') return await callback(req, env);
    if (path === '/auth/telegram') return await mini(req, env);
    return await logout(req, env);
  } catch { return error('AUTH_UNAVAILABLE', 503); }
}
