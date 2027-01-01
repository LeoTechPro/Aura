import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { getSession, handleAuth, safeReturnPath, sameOrigin, type AuthEnv } from './index';
import { base64url, digest, ISSUER, randomToken, subject, verifyMiniData, verifyTelegramIdToken } from './verification';

const origin = 'https://aura.example.test';
const bot = '123456789';
const userId = 987654321;
const nonce = randomToken();
const request = (path: string, init?: RequestInit) => new Request(`${origin}${path}`, init);
const migration = readFileSync(new URL('../../migrations/0002_auth.sql', import.meta.url), 'utf8');

// A real in-memory SQLite fixture for D1's SQL subset; no network, account or remote DB.
function fixture(): { env: AuthEnv; sql: DatabaseSync } {
  const sql = new DatabaseSync(':memory:');
  sql.exec(migration);
  function prepare(query: string) {
    const statement = sql.prepare(query);
    let bound: SQLInputValue[] = [];
    return {
      bind(...values: SQLInputValue[]) { bound = values; return this; },
      async first<T>() { return (statement.get(...bound) ?? null) as T | null; },
      async run() { return { success: true, meta: { changes: Number(statement.run(...bound).changes) } }; },
    };
  }
  const db = { prepare, async batch(statements: ReturnType<typeof prepare>[]) { sql.exec('BEGIN'); try { const results = []; for (const statement of statements) results.push(await statement.run()); sql.exec('COMMIT'); return results; } catch (e) { sql.exec('ROLLBACK'); throw e; } } };
  return { env: { DB: db as unknown as D1Database, APP_ORIGIN: origin, TELEGRAM_BOT_ID: bot, TELEGRAM_CLIENT_ID: bot, TELEGRAM_CLIENT_SECRET: 'synthetic-only' }, sql };
}
function sessionCookie(headers: Headers): string {
  const value = headers.getSetCookie().find(c => c.startsWith('__Host-aura_session='));
  assert.ok(value);
  return value.split(';')[0];
}

test('canonical identity uses the numerical user id only', () => {
  assert.deepEqual(subject(userId), { userId: `tg:${userId}`, telegramId: String(userId) });
  for (const id of ['987654321', 0, -1, 0.1, 2 ** 52, NaN, null]) assert.equal(subject(id), null);
});
test('OIDC verifies signature, issuer, audience, expiry, nonce and numeric id', async () => {
  const keys = await generateKeyPair('RS256');
  const other = await generateKeyPair('RS256');
  const now = new Date();
  const seconds = Math.floor(now.getTime() / 1000);
  const signed = (changes: Record<string, unknown> = {}, privateKey = keys.privateKey) => new SignJWT({ iss: ISSUER, aud: bot, sub: 'different-oidc-subject', iat: seconds, exp: seconds + 300, id: userId, nonce, ...changes }).setProtectedHeader({ alg: 'RS256' }).sign(privateKey);
  const verify = async (token: string) => verifyTelegramIdToken(token, bot, nonce, async () => keys.publicKey, now);
  assert.deepEqual(await verify(await signed()), subject(userId));
  for (const change of [{ iss: 'https://fake.example.test' }, { aud: '99999' }, { exp: seconds - 1 }, { nonce: 'another' }, { id: '987654321' }, { id: undefined }, { aud: [bot, '8888'] }, { azp: '9999' }]) assert.equal(await verify(await signed(change)), null);
  assert.equal(await verify(await signed({}, other.privateKey)), null);
});

test('Mini App Ed25519 verification binds signed data and bot ID, rejects stale, future, duplicates and tampering', async () => {
  const pair = await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify']) as CryptoKeyPair;
  const now = Math.floor(Date.now() / 1000);
  async function signed(authDate: number, id = userId) {
    const fields = new URLSearchParams({ query_id: 'synthetic-query', user: JSON.stringify({ id, first_name: 'Synthetic' }), auth_date: String(authDate), hash: 'untrusted-third-party-hash' });
    const message = `${bot}:WebAppData\n` + [...fields.entries()].filter(([k]) => k !== 'hash').sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => `${k}=${v}`).join('\n');
    fields.set('signature', base64url(new Uint8Array(await crypto.subtle.sign('Ed25519', pair.privateKey, new TextEncoder().encode(message)))));
    return fields.toString();
  }
  const data = await signed(now);
  const verify = (value: string, botId = bot) => verifyMiniData(value, botId, pair.publicKey, now);
  assert.deepEqual((await verify(data))?.session, subject(userId));
  assert.equal(await verify(data, '9999'), null);
  assert.equal(await verify(data.replace(String(userId), '1111')), null);
  assert.equal(await verify(`${data}&user=%7B%22id%22%3A1%7D`), null);
  assert.equal(await verify(await signed(now - 300)), null);
  assert.equal(await verify(await signed(now + 31)), null);
  assert.equal(await verify(await signed(now, -1)), null);
  // Synthetic signatures are never accepted by the production-fixed key.
  assert.equal(await verifyMiniData(data, bot), null);
  assert.equal(await verify('auth_date=1&user=%7B%22id%22%3A1%7D&signature=fake'), null);
});

test('origin validation, missing configuration, invalid methods and no open redirects', async () => {
  const { env } = fixture();
  assert.equal(await handleAuth(request('/api/today'), env), null);
  for (const broken of [{ ...env, TELEGRAM_BOT_ID: undefined }, { ...env, APP_ORIGIN: 'http://aura.example.test' }, { ...env, TELEGRAM_CLIENT_SECRET: undefined }, { ...env, TELEGRAM_CLIENT_ID: '99' }]) assert.equal((await handleAuth(request('/auth/login'), broken))?.status, 503);
  assert.equal((await handleAuth(request('/auth/logout', { method: 'POST', headers: { Origin: 'https://attacker.example.test' } }), env))?.status, 403);
  assert.equal((await handleAuth(request('/auth/telegram', { method: 'POST' }), env))?.status, 403);
  assert.equal((await handleAuth(request('/auth/logout'), env))?.status, 405);
  assert.equal(sameOrigin(request('/auth/logout', { headers: { Origin: origin } }), env), true);
  for (const unsafe of ['https://evil.example.test', '//evil.example.test','/\\evil.example.test','/%2f%2fevil.example.test','javascript:alert(1)','/auth/callback','/\r\nfoo']) assert.equal(safeReturnPath(unsafe, origin), '/');
  assert.equal(safeReturnPath('/oauth/authorize?next=https%3A%2F%2Fclient.test', origin), '/oauth/authorize?next=https%3A%2F%2Fclient.test');
  const forged = await handleAuth(request('/auth/telegram', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ initData: 'user={"id":99}&auth_date=123&signature=bad' }) }), env);
  assert.equal(forged?.status, 401);
  assert.equal(forged?.headers.get('Set-Cookie'), null);
});

test('OIDC state + browser binding, one-use code flow, PKCE, session rotation and logout against SQL fixture', async (t) => {
  const { env, sql } = fixture();
  const keys = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(keys.publicKey), alg: 'RS256', kid: 'synthetic', use: 'sig' };
  const start = await handleAuth(request('/auth/login?returnTo=%2Foauth%2Fauthorize%3Fstate%3Ddemo'), env);
  assert.equal(start?.status, 303);
  const link = new URL(start!.headers.get('Location')!);
  assert.equal(link.origin, ISSUER);
  assert.equal(link.searchParams.get('scope'), 'openid profile');
  assert.equal(link.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(link.searchParams.get('redirect_uri'), `${origin}/auth/callback`);
  const browserCookie = start!.headers.getSetCookie()[0];
  assert.match(browserCookie, /__Host-aura_oidc=.*; Path=\/; Secure; HttpOnly; SameSite=Lax;/);
  const callbackPath = `/auth/callback?code=synthetic-code&state=${link.searchParams.get('state')}`;
  let exchanges = 0;
  t.mock.method(globalThis, 'fetch', async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url instanceof Request ? url.url : url);
    if (path === `${ISSUER}/.well-known/jwks.json`) return Response.json({ keys: [jwk] });
    assert.equal(path, `${ISSUER}/token`);
    exchanges++;
    assert.equal(init?.redirect, 'error');
    assert.match(new Headers(init?.headers).get('Authorization') ?? '', /^Basic /);
    assert.equal(await digest(new URLSearchParams(String(init?.body)).get('code_verifier')!), link.searchParams.get('code_challenge'));
    return Response.json({ id_token: await new SignJWT({ id: userId, nonce: link.searchParams.get('nonce') }).setProtectedHeader({ alg: 'RS256', kid: 'synthetic' }).setIssuer(ISSUER).setAudience(bot).setSubject('oidc-sub').setIssuedAt().setExpirationTime('5m').sign(keys.privateKey) });
  });
  // Correct query but wrong browser cannot consume flow or reach provider.
  assert.equal((await handleAuth(request(callbackPath), env))?.status, 401);
  assert.equal(exchanges, 0);
  const callback = await handleAuth(request(callbackPath, { headers: { Cookie: browserCookie.split(';')[0] } }), env);
  assert.equal(callback?.status, 303);
  assert.equal(callback?.headers.get('Location'), '/oauth/authorize?state=demo');
  assert.equal(exchanges, 1);
  const cookie = sessionCookie(callback!.headers);
  assert.match(callback!.headers.getSetCookie().find(c => c.startsWith('__Host-aura_session='))!, /Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=86400/);
  const signedIn = request('/api/me', { headers: { Cookie: cookie } });
  assert.deepEqual(await getSession(signedIn, env), subject(userId));
  assert.equal((sql.prepare('SELECT token_hash FROM auth_sessions').get() as { token_hash: string }).token_hash, await digest(cookie.split('=')[1]));
  assert.equal((await handleAuth(request(callbackPath, { headers: { Cookie: browserCookie.split(';')[0] } }), env))?.status, 401);
  assert.equal(exchanges, 1);
  sql.prepare('UPDATE auth_sessions SET expires_at = 0').run();
  assert.equal(await getSession(signedIn, env), null);
  sql.prepare('UPDATE auth_sessions SET expires_at = ?').run(Math.floor(Date.now() / 1000) + 60);
  const logout = await handleAuth(request('/auth/logout', { method: 'POST', headers: { Origin: origin, Cookie: cookie } }), env);
  assert.equal(logout?.status, 200);
  assert.match(logout!.headers.getSetCookie().find(c => c.startsWith('__Host-aura_session='))!, /Max-Age=0/);
  assert.equal(await getSession(signedIn, env), null);
});
