const BOT = "https://t.me/intAuraBot";
const REPO = "https://github.com/LeoTechPro/Aura";
export function planStep(goal, energy) {
  if(typeof goal !== "string" || !goal.trim() || goal.length > 200 ||
      !["low","medium","high"].includes(energy)) throw new Error("Укажите цель до 200 символов и уровень энергии.");
  const steps = {
    low: "2 минуты: запишите один конкретный результат, который приблизит к цели.",
    medium: "10 минут: выберите самое маленькое действие и выполните его без отвлечений.",
    high: "25 минут: выделите один измеримый результат и завершите первый рабочий блок."
  };
  return {goal:goal.trim(), energy, step:steps[energy], stored:false};
}
const tools = [
  {name:"aura_status",description:"Узнать возможности Aura, текущий статус Telegram и синхронизации. Не читает личные записи.",inputSchema:{type:"object",properties:{},additionalProperties:false}},
  {name:"aura_plan_step",description:"Предложить один посильный шаг по указанной цели и уровню энергии. Действие не записывается и не отправляется в Telegram.",inputSchema:{type:"object",properties:{goal:{type:"string",maxLength:200},energy:{type:"string",enum:["low","medium","high"]}},required:["goal","energy"],additionalProperties:false}}
];
const rpc = (id,result) => Response.json({jsonrpc:"2.0",id,result},{headers:{"cache-control":"no-store"}});
const err = (id,code,message) => Response.json({jsonrpc:"2.0",id,error:{code,message}},{headers:{"cache-control":"no-store"}});
const content = (value,isError=false) => ({content:[{type:"text",text:typeof value==="string"?value:JSON.stringify(value)}],...(isError?{isError:true}:{})});
async function mcp(request) {
  if(request.method!=="POST") return new Response("Method not allowed",{status:405,headers:{allow:"POST"}});
  let x;
  try {const raw=await request.text(); if(raw.length>16000) return err(null,-32600,"Request too large"); x=JSON.parse(raw);} catch {return err(null,-32700,"Invalid JSON");}
  if(!x || Array.isArray(x) || x.jsonrpc!=="2.0" || typeof x.method!=="string") return err(x?.id??null,-32600,"Invalid request");
  const id=x.id??null;
  if(x.method==="server/discover") return rpc(id,{supportedVersions:["2026-07-28"],capabilities:{tools:{}}});
  if(x.method==="initialize") return rpc(id,{protocolVersion:"2026-07-28",capabilities:{tools:{}},serverInfo:{name:"Aura",version:"0.1.0"}});
  if(x.method==="notifications/initialized") return new Response(null,{status:204});
  if(x.method==="tools/list") return rpc(id,{tools});
  if(x.method==="ping") return rpc(id,{});
  if(x.method!=="tools/call") return err(id,-32601,"Method not found");
  if(!request.headers.get("oai-authenticated-user-id")) return rpc(id,content("Войдите в ChatGPT, чтобы использовать инструмент.",true));
  const args=x.params?.arguments??{};
  try {
    if(x.params?.name==="aura_status") return rpc(id,content({product:"Aura",telegram:BOT,source:REPO,site:"public",telegram_data_connected:false,personal_records_available:false,model_cost:"no model calls"}));
    if(x.params?.name==="aura_plan_step") return rpc(id,content(planStep(args.goal,args.energy)));
    return rpc(id,content("Неизвестный инструмент",true));
  } catch(e) {return rpc(id,content(e.message,true));}
}
const page = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#19192b"><title>Aura — один шаг к цели</title><meta name="description" content="Спокойный способ выбрать один маленький шаг."><style>
:root{color-scheme:dark;--bg:#181828;--panel:#222237;--text:#f7f3ff;--muted:#c0b9d1;--accent:#d9bbff;--line:#49435d;--radius:22px;font:16px/1.5 system-ui,sans-serif}
*{box-sizing:border-box}body{margin:0;color:var(--text);background:radial-gradient(ellipse at 82% 9%,#40345a 0,transparent 58%),var(--bg);min-height:100vh}
a{color:inherit}main{max-width:780px;padding:24px 20px 60px;margin:auto}header{display:flex;align-items:center;justify-content:space-between;margin-bottom:38px;gap:12px}
.brand{font-weight:750;font-size:26px;letter-spacing:-.05em;display:flex;gap:9px;align-items:center}.mark{width:26px;height:26px;border-radius:50%;border:5px solid var(--accent);box-shadow:0 0 24px #d9bbff66}
.badge{font-size:.875rem;color:var(--accent);border:1px solid var(--line);border-radius:100px;padding:6px 12px}.intro{margin-bottom:28px}h1{font-size:clamp(36px,8vw,60px);letter-spacing:-.06em;line-height:1.04;margin:0 0 14px;max-width:630px}p{color:var(--muted);margin:0 0 18px;font-size:1.05rem}
.card{background:#242237b8;border:1px solid var(--line);border-radius:var(--radius);padding:24px;box-shadow:0 18px 55px #0e0b1c55;margin-bottom:18px}h2{font-size:1.4rem;letter-spacing:-.03em;margin:0 0 8px}label,legend{font-weight:650}input{display:block;width:100%;margin:8px 0 18px;padding:14px;border:1px solid #6c6488;border-radius:12px;background:#1a1928;color:var(--text);font:inherit}fieldset{border:0;padding:0;margin:0 0 20px}.energy{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:8px}.energy label{font-weight:500;cursor:pointer}.energy input{position:absolute;opacity:0;width:1px}.energy span{display:block;text-align:center;padding:11px 6px;border:1px solid var(--line);border-radius:10px;font-size:.95rem}.energy input:checked+span{background:#d9bbff22;border-color:var(--accent);color:var(--accent)}.energy input:focus-visible+span{outline:2px solid var(--accent);outline-offset:3px}
button,.button{font:inherit;font-weight:650;cursor:pointer;border:0;border-radius:12px;padding:13px 17px;background:var(--accent);color:#21162e;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;min-height:48px}button:hover,.button:hover{background:#e5d1ff}button:focus-visible,.button:focus-visible,input:focus-visible,a:focus-visible{outline:2px solid #fff;outline-offset:3px}.result{margin-top:18px;padding:16px;background:#1b192a;border-radius:12px;line-height:1.5;color:var(--text)}.result[hidden]{display:none}.tiny{font-size:.875rem;margin:10px 0 0;color:var(--muted)}.links{display:flex;gap:14px;align-items:center;flex-wrap:wrap}.textlink{color:var(--accent);text-underline-offset:4px}footer{color:var(--muted);font-size:.875rem;margin-top:26px} @media(max-width:450px){main{padding:20px 16px 42px}header{margin-bottom:32px}.card{padding:19px}.badge{font-size:.8rem} .energy span{font-size:.88rem}}
</style></head><body><main>
<header><div class="brand"><span class="mark" aria-hidden="true"></span>Aura</div><span class="badge">Open source · v1</span></header>
<section class="intro"><h1>Не всё сразу.<br>Один шаг.</h1><p>Сформулируйте цель, оцените силы на сегодня и выберите небольшое действие. Без давления, без бесконечных списков.</p><div class="links"><a class="button" href="${BOT}" target="_blank" rel="noopener">Открыть в Telegram</a><a class="textlink" href="${REPO}" target="_blank" rel="noopener">Исходный код</a></div></section>
<section class="card" aria-labelledby="try"><h2 id="try">Попробуйте прямо здесь</h2><p>Демонстрация работает в браузере без сохранения записей.</p>
<form id="step-form"><label for="goal">Что для вас важно?</label><input id="goal" name="goal" maxlength="200" required placeholder="Например, вернуться к чтению"><fieldset><legend>Сколько сил сейчас?</legend><div class="energy"><label><input type="radio" name="energy" value="low"><span>Мало</span></label><label><input type="radio" name="energy" value="medium" checked><span>Достаточно</span></label><label><input type="radio" name="energy" value="high"><span>Много</span></label></div></fieldset><button type="submit">Выбрать шаг</button><div class="result" id="step-result" hidden role="status"></div><p class="tiny">Данные этой формы не передаются и не сохраняются.</p></form></section>
<section class="card"><h2>AI-first, без чужих расходов</h2><p>Инструменты Aura в ChatGPT помогают сформулировать посильный шаг с использованием вашей подписки. Связь с личными данными Telegram ещё не подключена.</p><p class="tiny">MCP: просмотр статуса и предложение шага. Доступ к записям, синхронизация и запись в Telegram пока недоступны.</p></section>
<footer>© Aura · Apache-2.0 · Не медицинский сервис.</footer>
</main><script>
document.querySelector("#step-form").addEventListener("submit",function(e){e.preventDefault();const goal=document.querySelector("#goal").value.trim();const energy=new FormData(e.target).get("energy");if(!goal)return;const steps={low:"2 минуты: запишите один конкретный результат, который приблизит к цели.",medium:"10 минут: выберите самое маленькое действие и выполните его без отвлечений.",high:"25 минут: выделите один измеримый результат и завершите первый рабочий блок."};const result=document.querySelector("#step-result");result.textContent=steps[energy];result.hidden=false;});</script></body></html>`;
export default {async fetch(request) {
  const path=new URL(request.url).pathname;
  if(path==="/mcp")return mcp(request);
  if(path==="/healthz")return Response.json({ok:true,telegram_data_connected:false},{headers:{"cache-control":"no-store"}});
  if(path!=="/")return new Response("Not found",{status:404});
  if(request.method!=="GET"&&request.method!=="HEAD")return new Response("Method not allowed",{status:405});
  return new Response(request.method==="HEAD"?null:page,{headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff","referrer-policy":"no-referrer","content-security-policy":"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"}});
}};
