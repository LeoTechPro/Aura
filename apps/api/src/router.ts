import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';
import { AuthorizationError, CimdFetchError } from '@cloudflare/workers-oauth-provider';
import { createAuraService, DomainError } from './domain/index.ts';
import { getSession, handleAuth, sameOrigin, type AuthEnv } from './auth/index.ts';
import { digest } from './auth/verification.ts';
import type { ActionSuggestion, CheckinInput } from '../../../packages/contracts/index.ts';

export interface Env extends AuthEnv {
  ASSETS: Fetcher;
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER?: OAuthHelpers;
}
const allowedScopes = ['aura:read', 'aura:write'] as const;
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
export const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
export const error = (code: string, message: string, status: number) => json({error:{code,message}}, status);
export function validOrigin(env: Env): string | null {
  try { const u = new URL(env.APP_ORIGIN ?? ''); return u.protocol === 'https:' && u.origin === env.APP_ORIGIN && u.hostname !== 'aura.invalid' ? u.origin : null; } catch { return null; }
}
export function trustedHost(req:Request,env:Env): boolean { return new URL(req.url).origin === validOrigin(env); }
export function allowedMcpOrigin(req:Request,env:Env): boolean {
  const origin=req.headers.get('Origin'); return trustedHost(req,env) && (origin===null || origin===validOrigin(env) || origin==='https://chatgpt.com');
}
export function escapeHtml(s:string):string { return s.replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`); }
const denied = () => error('UNAUTHORIZED','Authentication required.',401);
const invalid = () => error('INVALID_INPUT','Invalid or unsupported request.',400);
const unavailable = () => error('AUTH_UNAVAILABLE','Service is not configured.',503);
const badMethod=() => error('METHOD_NOT_ALLOWED','Method not allowed.',405);
async function parseBody(req:Request) {
  if ((req.headers.get('Content-Type')??'').split(';')[0]!=='application/json') throw new DomainError('INVALID_INPUT',400,'JSON required.');
  const reader=req.body?.getReader(); if(!reader) throw new DomainError('INVALID_INPUT',400,'JSON required.');
  let length=0; const decoder=new TextDecoder('utf-8',{fatal:true});let text='';
  try { for(;;){const {done,value}=await reader.read();if(done)break; length+=value.byteLength; if(length>16384){await reader.cancel();throw new DomainError('INVALID_INPUT',413,'Request too large.');}text+=decoder.decode(value,{stream:true});}text+=decoder.decode(); }
  catch(e){if(e instanceof DomainError)throw e;throw new DomainError('INVALID_INPUT',400,'Malformed JSON.');}
  let value:unknown;try{value=JSON.parse(text);}catch{throw new DomainError('INVALID_INPUT',400,'Malformed JSON.');}
  if (!value || Array.isArray(value) || typeof value!=='object') throw new DomainError('INVALID_INPUT',400,'Object required.');
  return value as Record<string,unknown>;
}
function only(body:Record<string,unknown>,keys:string[]){if(Object.keys(body).some(k=>!keys.includes(k)))throw new DomainError('INVALID_INPUT',400,'Unknown field.');}
export async function apiRouter(req:Request,env:Env):Promise<Response> {
  if(!trustedHost(req,env))return unavailable();
  const session=await getSession(req,env); if(!session)return denied();
  const url=new URL(req.url);const svc=createAuraService(env.DB,session.userId); const day=url.searchParams.get('day')??undefined;
  if(req.method==='GET') {
    if(url.pathname==='/api/today') return json(await svc.today(day));
    if(url.pathname==='/api/week') return json(await svc.week(day));
    if(url.pathname==='/api/profile') return json({id:session.userId,telegramId:session.telegramId});
    return error('NOT_FOUND','Not found.',404);
  }
  if(!sameOrigin(req,env)) return error('FORBIDDEN','Origin not authorized.',403);
  const key=req.headers.get('Idempotency-Key');if(!key)return invalid();
  const body=await parseBody(req);
  if(req.method==='POST' && url.pathname==='/api/goals'){only(body,['title']);return json(await svc.addGoal(body.title as string,key),201);}
  if(req.method==='POST' && url.pathname==='/api/checkins'){only(body,['day','mood','energy','note']);return json(await svc.checkin(body as unknown as CheckinInput,key),201);}
  if(req.method==='POST' && url.pathname==='/api/actions'){only(body,['day','goalId','text','minutes','custom']);if(body.custom!==undefined&&body.custom!==true)return invalid();return json(await svc.confirmAction(body as unknown as ActionSuggestion&{day:string;custom?:true},key),201);}
  if(req.method==='PATCH' && /^\/api\/actions\/[^/]+$/.test(url.pathname)){only(body,['status']);if(body.status!=='done'&&body.status!=='skipped')return invalid();let id:string;try{id=decodeURIComponent(url.pathname.split('/')[3]);}catch{return invalid();}return json(await svc.setActionStatus(id,body.status,key));}
  return badMethod();
}
function consentPage(details:{clientName:string;clientDomain?:string;redirectHost:string;redirectIsLoopback:boolean;scope:string[]},handle:string):string {
  const labels:Record<string,string>={'aura:read':'Читать ваши цели, чекины, выбранные шаги и динамику','aura:write':'Записывать новые шаги или чекины после вашего подтверждения'};
  const list=details.scope.filter(s=>allowedScopes.includes(s as typeof allowedScopes[number])).map(s=>`<label class="scope"><input name="scope" type="checkbox" value="${escapeHtml(s)}" checked> ${escapeHtml(labels[s])}</label>`).join('');
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Aura — подключение</title><style>body{font:16px system-ui;background:#f4f7f4;color:#173c36;margin:40px auto;padding:24px;max-width:520px}h1{font-size:26px}.scope{display:block;padding:18px;border:1px solid #c9d6ce;border-radius:12px;margin:12px 0}button{padding:14px 20px;margin:8px 8px 8px 0;border-radius:10px;border:1px solid #43695d;background:#d7e9dd;color:#173c36}</style><main><h1>Подключить ${escapeHtml(details.clientName)} к Aura?</h1><p>${details.clientDomain?`Домен клиента: ${escapeHtml(details.clientDomain)}.`:'Имя клиента указано им самим.'} Доступ будет передан на ${escapeHtml(details.redirectHost)}.</p>${details.redirectIsLoopback?'<p>Это приложение на вашем устройстве. Продолжайте только если вы сами начали вход.</p>':''}<p>Выберите, что разрешить. Aura не оплачивает запросы к ИИ.</p><form method="post"><input type="hidden" name="handle" value="${escapeHtml(handle)}">${list}<button name="decision" value="approve">Разрешить</button><button name="decision" value="deny">Отказать</button></form></main></html>`;
}
async function authorize(req:Request,env:Env):Promise<Response> {
  if(!trustedHost(req,env)||!env.OAUTH_PROVIDER)return unavailable();
  const oauth=env.OAUTH_PROVIDER;const session=await getSession(req,env);
  if(req.method==='GET') {
    // Validate the request before passing it through login, then revalidate on return.
    const parsed=await oauth.parseAuthRequest(req);
    if(!session){const url=new URL(req.url);return Response.redirect(`${validOrigin(env)}/auth/login?returnTo=${encodeURIComponent(url.pathname+url.search)}`,303);}
    const details=await oauth.describeConsent(parsed);
    if(!details.scope.includes('aura:read') || details.scope.some(s=>!allowedScopes.includes(s as typeof allowedScopes[number])))return invalid();
    const pending=await oauth.beginConsent(parsed);
    const now=Math.floor(Date.now()/1000), hash=await digest(pending.handle);
    await env.DB.batch([env.DB.prepare('DELETE FROM auth_mcp_consents WHERE expires_at<=?').bind(now),env.DB.prepare('INSERT INTO auth_mcp_consents(handle_hash,user_id,scopes_json,expires_at) VALUES (?,?,?,?)').bind(hash,session.userId,JSON.stringify(details.scope),now+600)]);
    pending.headers.set('Content-Type','text/html; charset=utf-8');pending.headers.set('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");pending.headers.set('Cache-Control','no-store');pending.headers.set('Referrer-Policy','no-referrer');
    return new Response(consentPage(details,pending.handle),{headers:pending.headers});
  }
  if(req.method!=='POST')return badMethod();
  if(!session)return denied();if(!sameOrigin(req,env))return error('FORBIDDEN','Origin not authorized.',403);
  const form=await req.formData();const handle=form.get('handle');if(typeof handle!=='string'||handle.length>2048)return invalid();
  const owned=await env.DB.prepare('DELETE FROM auth_mcp_consents WHERE handle_hash=? AND user_id=? AND expires_at>? RETURNING scopes_json').bind(await digest(handle),session.userId,Math.floor(Date.now()/1000)).first<{scopes_json:string}>();
  if(!owned)return error('CONSENT_EXPIRED','Restart authorization.',400);
  if(form.get('decision')!=='approve'){const denied=await oauth.denyConsent(req,handle);return new Response(null,{status:302,headers:denied.headers});}
  const available=JSON.parse(owned.scopes_json) as string[];const scopes=form.getAll('scope').map(String);
  if(!scopes.includes('aura:read')||scopes.some(s=>!available.includes(s)||!allowedScopes.includes(s as typeof allowedScopes[number])))return invalid();
  const approved=await oauth.approveConsent(req,handle,{scope:[...new Set(scopes)]});
  const {redirectTo}=await oauth.completeAuthorization({request:approved.request,userId:`tg_${session.telegramId}`,metadata:{},scope:approved.request.scope,props:{userId:session.userId}});
  approved.headers.set('Location',redirectTo);return new Response(null,{status:302,headers:approved.headers});
}
export async function defaultRouter(req:Request,env:Env):Promise<Response> {
  const p=new URL(req.url).pathname;
  try {
    if(p.startsWith('/api/'))return await apiRouter(req,env);
    if(p.startsWith('/auth/'))return await handleAuth(req,env)??error('NOT_FOUND','Not found.',404);
    if(p==='/authorize')return await authorize(req,env);
    const response=await env.ASSETS.fetch(req);const h=new Headers(response.headers);
    h.set('X-Content-Type-Options','nosniff');h.set('Referrer-Policy','no-referrer');
    if(h.get('Content-Type')?.startsWith('text/html')){h.set('Cache-Control','no-store');h.set('Content-Security-Policy',"default-src 'self'; script-src 'self' https://telegram.org; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self' https://web.telegram.org https://*.telegram.org; base-uri 'self'; form-action 'self'");}
    return new Response(response.body,{status:response.status,headers:h});
  } catch(e) {
    if(e instanceof DomainError)return error(e.code,e.message,e.status);
    if(e instanceof AuthorizationError && e.redirectTo && p==='/authorize')return Response.redirect(e.redirectTo,302);
    if(e instanceof AuthorizationError || e instanceof CimdFetchError)return error('AUTHORIZATION_ERROR','Restart authorization.',400);
    return error('UNAVAILABLE','Please retry later; no paid fallback is configured.',503);
  }
}
