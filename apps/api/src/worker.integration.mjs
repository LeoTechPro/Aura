import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFile } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
const origin='https://aura.test';
const mf=new Miniflare(convertV4MiniflareOptions({modules:true, scriptPath:process.env.AURA_TEST_BUNDLE||'.wrangler/dry-run/index.js', compatibilityDate:'2026-12-31',compatibilityFlags:['nodejs_compat'], d1Databases:{DB:'aura-test-db'},kvNamespaces:{OAUTH_KV:'aura-test-kv'},bindings:{APP_ORIGIN:origin,TELEGRAM_BOT_ID:'123456789'}, serviceBindings:{ASSETS:()=>new Response('<!doctype html><title>Aura</title>',{headers:{'Content-Type':'text/html'}})}}));
const digest=s=>createHash('sha256').update(s).digest('base64url');
const uidA='tg:10001',uidB='tg:10002',tokenA=randomBytes(32).toString('base64url'),tokenB=randomBytes(32).toString('base64url');
const cookieA=`__Host-aura_session=${tokenA}`,cookieB=`__Host-aura_session=${tokenB}`;
const call=(path,opts={})=>mf.dispatchFetch(origin+path,{redirect:'manual',...opts});
const mutate=(path,cookie,key,body,method='POST',site=origin)=>call(path,{method,headers:{Cookie:cookie,Origin:site,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(body)});
const get=(path,cookie)=>call(path,{headers:{Cookie:cookie}});
try {
 const db=await mf.getD1Database('DB');
 for(const name of ['0001_aura.sql','0002_auth.sql','0003_mcp_consent.sql']){
   const sql=(await readFile(new URL('../migrations/'+name,import.meta.url),'utf8')).replace(/^\s*--[^\n]*$/gm,'');
   await db.batch(sql.split(';').map(x=>x.trim()).filter(Boolean).map(s=>db.prepare(s)));
 }
 await db.batch([[tokenA,uidA,'10001'],[tokenB,uidB,'10002']].map(([token,uid,tid])=>db.prepare('INSERT INTO auth_sessions(token_hash,user_id,telegram_id,expires_at) VALUES (?,?,?,?)').bind(digest(token),uid,tid,Math.floor(Date.now()/1000)+3600)));
 const date='2027-01-01';
 assert.equal((await call('/api/today')).status,401);
 assert.equal((await mutate('/api/goals',cookieA,'goal-key',{title:'Synthetic goal'},'POST','https://untrusted.invalid')).status,403);
 const g=await mutate('/api/goals',cookieA,'goal-key',{title:'Synthetic goal'}); assert.equal(g.status,201);const goal=await g.json();
 const c=await mutate('/api/checkins',cookieA,'check-key',{day:date,mood:'neutral',energy:'low'}); assert.equal(c.status,201); assert.equal((await c.json()).energy,'low');
 const t=await (await get('/api/today?day='+date,cookieA)).json();assert.equal(t.goals[0].id,goal.id);assert.equal(t.suggestion.minutes,3);
 const a=await mutate('/api/actions',cookieA,'action-key',{...t.suggestion,day:date});assert.equal(a.status,201);const action=await a.json();
 const retry=await mutate('/api/actions',cookieA,'action-key',{...t.suggestion,day:date});assert.deepEqual(await retry.json(),action);
 const isolated=await (await get('/api/today?day='+date,cookieB)).json();assert.deepEqual(isolated.goals,[]);assert.deepEqual(isolated.actions,[]);assert.equal(isolated.checkin,null);
 assert.equal((await mutate('/api/actions/'+action.id,cookieB,'attack',{status:'done'},'PATCH')).status,404);
 const wk=await (await get('/api/week?day='+date,cookieA)).json();assert.equal(wk.length,7);assert.equal(wk.at(-1).pendingCount,1);assert.equal(wk[0].checkinCount,0);
 const resolution=await mutate('/api/actions/'+action.id,cookieA,'done',{status:'done'},'PATCH');assert.equal(resolution.status,200);assert.equal((await resolution.json()).status,'done');
 const denied=await call('/mcp',{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'test',version:'1'}}})});assert.equal(denied.status,401);
 const md=await call('/.well-known/oauth-protected-resource/mcp');assert.equal(md.status,200);assert.equal((await md.json()).resource,origin+'/mcp');
 const reg=await call('/oauth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({client_name:'Synthetic client',redirect_uris:['https://client.test/callback'],response_types:['code'],grant_types:['authorization_code','refresh_token'],token_endpoint_auth_method:'none'})}); assert.equal(reg.status,201);const client=await reg.json();
 const verifier=randomBytes(32).toString('base64url'),params=new URLSearchParams({client_id:client.client_id,redirect_uri:'https://client.test/callback',response_type:'code',scope:'aura:read aura:write',state:'synthetic-state',code_challenge:digest(verifier),code_challenge_method:'S256',resource:origin+'/mcp'});
 const consent=await get('/authorize?'+params,cookieA);assert.equal(consent.status,200);const consentHtml=await consent.text();const handle=consentHtml.match(/name="handle" value="([^"]+)"/)?.[1];assert.ok(handle);const bound=consent.headers.getSetCookie().map(s=>s.split(';')[0]).join('; ');assert.ok(bound);
 const decide=(cookie)=>call('/authorize',{method:'POST',headers:{Cookie:cookie+'; '+bound,Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams([['handle',handle],['scope','aura:read'],['scope','aura:write'],['decision','approve']])});
 assert.equal((await decide(cookieB)).status,400);
 const approved=await decide(cookieA);assert.equal(approved.status,302);const redirected=new URL(approved.headers.get('Location'));assert.equal(redirected.origin,'https://client.test');const code=redirected.searchParams.get('code');assert.ok(code);
 const exchange=await call('/oauth/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'authorization_code',code,client_id:client.client_id,redirect_uri:'https://client.test/callback',code_verifier:verifier,resource:origin+'/mcp'})});assert.equal(exchange.status,200);const {access_token}=await exchange.json();assert.ok(access_token);
 const rpc=(method,params,id)=>call('/mcp',{method:'POST',headers:{Authorization:'Bearer '+access_token,'Content-Type':'application/json','Accept':'application/json, text/event-stream','MCP-Protocol-Version':'2025-03-26'},body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
 const initialized=await rpc('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'test',version:'1'}},1);assert.equal(initialized.status,200);
 const result=await rpc('tools/call',{name:'aura_today',arguments:{day:date}},2);assert.equal(result.status,200);const content=await result.json();assert.equal(content.result.structuredContent.result.goals[0].id,goal.id);
 console.log('PASS real workerd/D1/KV: 2-user isolation, CSRF, exact retry, week pending, DCR/PKCE/user-bound OAuth consent, authenticated MCP.');
} finally { await mf.dispose(); }
