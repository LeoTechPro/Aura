import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

export const ISSUER = 'https://oauth.telegram.org';
export const MINI_MAX_AGE = 300;
const TELEGRAM_MINI_KEY = 'e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d';
const telegramKeys = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks.json`));
const utf8 = new TextEncoder();
const maxTelegramId = 2 ** 52 - 1;

export type Session = { userId: string; telegramId: string };
export function subject(id: unknown): Session | null {
  // Telegram documents numerical IDs of up to 52 significant bits.
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || id > maxTelegramId) return null;
  return { userId: `tg:${id}`, telegramId: String(id) };
}
export function validBotId(id: string | undefined): id is string {
  return typeof id === 'string' && /^[1-9][0-9]{0,15}$/.test(id) && subject(Number(id)) !== null;
}
export function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function randomToken(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}
export async function digest(value: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(value))));
}
export async function verifyTelegramIdToken(token: string, audience: string, nonce: string, key: JWTVerifyGetKey = telegramKeys, now = new Date()): Promise<Session | null> {
  try {
    if (!validBotId(audience) || !nonce || typeof token !== 'string' || token.length > 16_384) return null;
    const { payload } = await jwtVerify(token, key, {
      issuer: ISSUER, audience, algorithms: ['RS256', 'ES256'],
      requiredClaims: ['iss', 'aud', 'sub', 'iat', 'exp', 'id', 'nonce'], currentDate: now,
      maxTokenAge: '1 hour', clockTolerance: 30,
    });
    // Reject unexpected multi-audience tokens and authorized parties.
    if (payload.aud !== audience && (!Array.isArray(payload.aud) || payload.aud.length !== 1 || payload.aud[0] !== audience)) return null;
    if (payload.azp !== undefined && payload.azp !== audience) return null;
    if (payload.nonce !== nonce || typeof payload.sub !== 'string' || !payload.sub || typeof payload.exp !== 'number' || payload.exp <= now.getTime() / 1000) return null;
    return subject(payload.id);
  } catch { return null; }
}

// The runtime always uses the fixed production public key; the verifier accepts a
// CryptoKey only for pure cryptographic unit tests, never through an env/request.
export async function verifyMiniData(initData: string, botId: string, key?: CryptoKey, now = Math.floor(Date.now() / 1000)): Promise<{ session: Session; assertionHash: string; expiresAt: number } | null> {
  try {
    if (!validBotId(botId) || typeof initData !== 'string' || !initData || initData.length > 8192) return null;
    const fields = new Map<string, string>();
    for (const [name, value] of new URLSearchParams(initData)) {
      if (fields.has(name) || !/^[a-zA-Z0-9_]+$/.test(name) || /[\r\n]/.test(value)) return null;
      fields.set(name, value);
    }
    const rawSignature = fields.get('signature') ?? '';
    if (!/^[\w-]{86}(?:==)?$/.test(rawSignature)) return null;
    const sig = Uint8Array.from(atob(rawSignature.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')), c => c.charCodeAt(0));
    const authDateRaw = fields.get('auth_date') ?? '';
    if (!/^[1-9][0-9]{0,12}$/.test(authDateRaw)) return null;
    const authDate = Number(authDateRaw);
    if (authDate > now + 30 || authDate <= now - MINI_MAX_AGE) return null;
    const check = `${botId}:WebAppData\n` + [...fields.keys()].filter(k => k !== 'hash' && k !== 'signature').sort().map(k => `${k}=${fields.get(k)}`).join('\n');
    const publicKey = key ?? await crypto.subtle.importKey('raw', Uint8Array.from(TELEGRAM_MINI_KEY.match(/../g)!, h => parseInt(h, 16)), { name: 'Ed25519' }, false, ['verify']);
    if (!(await crypto.subtle.verify('Ed25519', publicKey, sig, utf8.encode(check)))) return null;
    const user: unknown = JSON.parse(fields.get('user') ?? 'null');
    const session = typeof user === 'object' && user !== null && 'id' in user ? subject(user.id) : null;
    if (!session) return null;
    // Canonical base64 prevents alternate encodings from bypassing one-use check.
    return { session, assertionHash: await digest(`${botId}:${base64url(sig)}`), expiresAt: authDate + MINI_MAX_AGE };
  } catch { return null; }
}
