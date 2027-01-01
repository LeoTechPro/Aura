const BOT = "https://t.me/intAuraBot";
const REPO = "https://github.com/LeoTechPro/Aura";
const STEPS = {
  low: "За 2 минуты запишите один результат, который приблизит вас к цели.",
  medium: "Выберите самое маленькое действие и уделите ему 10 минут.",
  high: "Выделите 25 минут без отвлечений и завершите одну часть задачи."
};
export function planStep(goal, energy) {
  if(typeof goal !== "string" || !goal.trim() || goal.length > 200 ||
      (typeof energy!=="string" || !Object.hasOwn(STEPS,energy))) throw new Error("Укажите цель до 200 символов и уровень энергии.");
  return {goal:goal.trim(), energy, step:STEPS[energy], stored:false};
}
const tools = [
  {name:"aura_status",description:"Узнать возможности Aura, текущий статус Telegram и синхронизации. Не читает личные записи.",inputSchema:{type:"object",properties:{},additionalProperties:false}},
  {name:"aura_plan_step",description:"Предложить один посильный шаг по указанной цели и уровню энергии. Действие не записывается и не отправляется в Telegram.",inputSchema:{type:"object",properties:{goal:{type:"string",maxLength:200},energy:{type:"string",enum:Object.keys(STEPS)}},required:["goal","energy"],additionalProperties:false}}
];
const rpc = (id,result) => Response.json({jsonrpc:"2.0",id,result},{headers:{"cache-control":"no-store"}});
const err = (id,code,message) => Response.json({jsonrpc:"2.0",id,error:{code,message}},{headers:{"cache-control":"no-store"}});
const content = (value,isError=false) => ({content:[{type:"text",text:typeof value==="string"?value:JSON.stringify(value)}],...(isError?{isError:true}:{})});
// Enforce the decoded limit even for chunked requests or a missing Content-Length.
// Stop reading overlong bodies before copying them to a single string.
async function readRequest(request) {
  const maxChars = 16000, maxBytes = 4 * maxChars;
  if (Number(request.headers.get("content-length")) > maxBytes) return null;
  if (!request.body) return "";
  const decoder = new TextDecoder("utf-8", {fatal:true});
  let raw = "", bytes = 0;
  for await (const chunk of request.body) {
    bytes += chunk.byteLength;
    if (bytes > maxBytes) return null;
    raw += decoder.decode(chunk, {stream:true});
    if (raw.length > maxChars) return null;
  }
  return raw + decoder.decode();
}

async function mcp(request) {
  if(request.method!=="POST") return new Response("Method not allowed",{status:405,headers:{allow:"POST"}});
  let x;
  try {
    const raw = await readRequest(request);
    if (raw === null) return err(null,-32600,"Request too large");
    x = JSON.parse(raw);
  } catch { return err(null,-32700,"Invalid JSON"); }
  const id = x?.id ?? null;
  if (id !== null && typeof id !== "string" && !Number.isSafeInteger(id)) return err(null,-32600,"Invalid request");
  if (!x || Array.isArray(x) || x.jsonrpc!=="2.0" || typeof x.method!=="string") return err(id,-32600,"Invalid request");
  if(x.method==="server/discover") return rpc(id,{supportedVersions:["2026-07-28"],capabilities:{tools:{}}});
  if(x.method==="initialize") return rpc(id,{protocolVersion:"2026-07-28",capabilities:{tools:{}},serverInfo:{name:"Aura",version:"0.1.0"}});
  if(x.method==="notifications/initialized") return new Response(null,{status:204});
  if(x.method==="tools/list") return rpc(id,{tools});
  if(x.method==="ping") return rpc(id,{});
  if(x.method!=="tools/call") return err(id,-32601,"Method not found");
  if(!request.headers.get("oai-authenticated-user-id")?.trim()) return rpc(id,content("Войдите в ChatGPT, чтобы использовать инструмент.",true));
  const tool = tools.find(t => t.name === x.params?.name);
  if (!tool) return rpc(id,content("Неизвестный инструмент",true));
  const {arguments:args = {}} = x.params;
  if (!args || typeof args !== "object" || Array.isArray(args) ||
      Object.keys(args).some(k => !Object.hasOwn(tool.inputSchema.properties,k))) {
    return rpc(id,content("Проверьте параметры инструмента.",true));
  }
  try {
    if(x.params?.name==="aura_status") return rpc(id,content({product:"Aura",telegram:BOT,source:REPO,site:"public",telegram_data_connected:false,personal_records_available:false,model_cost:"no model calls"}));
    if(x.params?.name==="aura_plan_step") return rpc(id,content(planStep(args.goal,args.energy)));
    return rpc(id,content("Неизвестный инструмент",true));
  } catch(e) {return rpc(id,content(e.message,true));}
}
export const clientScript = `
const root = document.documentElement;
const theme = document.getElementById("theme");
const device = matchMedia("(prefers-color-scheme: dark)");
const isDark = () => root.dataset.idTheme ? root.dataset.idTheme === "dark" : device.matches;
function reflectTheme() {
  const dark = isDark();
  theme.setAttribute("aria-pressed",String(dark));
  theme.title = dark ? "Включить дневную тему" : "Включить ночную тему";
  document.querySelector('meta[name="theme-color"]').content =
    getComputedStyle(root).getPropertyValue("--id-bg").trim();
}
try {
  const saved = localStorage.getItem("aura.theme");
  if (saved === "light" || saved === "dark") root.dataset.idTheme = saved;
} catch {}
reflectTheme();
device.addEventListener("change",reflectTheme);
theme.addEventListener("click", () => {
  const nextDark = !isDark();
  // Switching back to the device's current appearance restores automatic mode.
  if (nextDark === device.matches) delete root.dataset.idTheme;
  else root.dataset.idTheme = nextDark ? "dark" : "light";
  reflectTheme();
  try {
    if (root.dataset.idTheme) localStorage.setItem("aura.theme",root.dataset.idTheme);
    else localStorage.removeItem("aura.theme");
  } catch {}
});
const form = document.querySelector("#step-form");
const goal = document.querySelector("#goal");
const result = document.querySelector("#step-result");
const steps = ${JSON.stringify(STEPS)};
form.addEventListener("input", () => {
  result.hidden = true;
  result.textContent = "";
  goal.setCustomValidity("");
});
form.addEventListener("submit", event => {
  event.preventDefault();
  if (!goal.value.trim()) {
    goal.setCustomValidity("Укажите цель.");
    goal.reportValidity();
    return;
  }
  result.textContent = steps[new FormData(form).get("energy")];
  result.hidden = false;
  result.scrollIntoView({block:"nearest"});
});`;

export const pageStyles = `
*{box-sizing:border-box}html{font-family:var(--id-font);font-size:100%;line-height:1.45}body{margin:0;color:var(--id-text);background:radial-gradient(ellipse at 82% 9%,color-mix(in srgb,var(--id-accent) 15%,transparent),transparent 58%),var(--id-bg);min-height:100vh;font-weight:400;font-synthesis:none}
a{color:inherit}main{max-width:780px;padding:var(--id-space-6) var(--id-space-5) var(--id-space-10);margin:auto}header{display:flex;align-items:center;justify-content:space-between;margin-bottom:var(--id-space-8);gap:var(--id-space-3);flex-wrap:wrap}
.brand{font-weight:700;font-size:var(--id-type-5);letter-spacing:-.03em;display:flex;gap:var(--id-space-2);align-items:center}.mark{width:26px;height:26px;border-radius:50%;border:5px solid var(--id-accent);box-shadow:0 0 24px color-mix(in srgb,var(--id-accent) 35%,transparent)}
.intro{margin-bottom:var(--id-space-7)}h1{font-size:clamp(var(--id-type-6),8vw,var(--id-type-8));font-weight:700;letter-spacing:-.035em;line-height:1.04;margin:0 0 var(--id-space-4);max-width:630px}p{color:var(--id-muted);margin:0 0 var(--id-space-5);font-size:var(--id-type-2)}
.card{background:var(--id-glass);border:1px solid var(--id-border);border-radius:var(--id-radius-lg);padding:var(--id-space-6);box-shadow:var(--id-shadow);margin-bottom:var(--id-space-4)}h2{font-size:var(--id-type-4);font-weight:600;letter-spacing:-.02em;margin:0 0 var(--id-space-2)}label,legend{font-weight:600}input{display:block;width:100%;margin:var(--id-space-2) 0 var(--id-space-5);padding:var(--id-space-3);min-height:var(--id-control);border:1px solid var(--id-border-strong);border-radius:var(--id-radius-sm);background:var(--id-well);color:var(--id-text);font:inherit}fieldset{border:0;padding:0;margin:0 0 var(--id-space-5)}.energy{display:grid;grid-template-columns:1fr 1.48fr 1fr;gap:var(--id-space-2);margin-top:var(--id-space-2)}.energy label{font-weight:500;cursor:pointer}.energy input{position:absolute;opacity:0;width:1px;height:1px;min-height:0;margin:0;padding:0}.energy span{display:grid;place-items:center;min-height:var(--id-control);text-align:center;padding:8px 6px;border:1px solid var(--id-border-strong);border-radius:var(--id-radius-sm);font-size:var(--id-type-2);background:var(--id-surface)}.energy input:checked+span{background:color-mix(in srgb,var(--id-accent) 18%,var(--id-surface));border-color:var(--id-accent);color:var(--id-text);font-weight:600}
button,.button{font:inherit;font-weight:600;cursor:pointer;border:1px solid color-mix(in srgb,var(--id-primary) 54%,var(--id-border));border-radius:var(--id-radius);padding:0 17px;background:linear-gradient(135deg,color-mix(in srgb,var(--id-primary) 92%,var(--id-surface)),color-mix(in srgb,var(--id-primary) 85%,var(--id-raised)));color:var(--id-on-primary);text-decoration:none;display:inline-flex;align-items:center;justify-content:center;min-height:var(--id-control);box-shadow:inset 0 1px 0 #ffffff38,0 5px 16px color-mix(in srgb,var(--id-shadow-color) 52%,transparent);transition:transform var(--id-fast) var(--id-ease),filter var(--id-fast) var(--id-ease)}button:hover,.button:hover{filter:brightness(1.055);transform:translateY(-1px)}button:focus-visible,.button:focus-visible,input:focus-visible,a:focus-visible{outline:2px solid var(--id-focus);outline-offset:3px}.result{margin-top:var(--id-space-5);padding:var(--id-space-4);background:var(--id-well);border:1px solid var(--id-border);border-radius:var(--id-radius-sm);line-height:1.5;color:var(--id-text)}.result[hidden]{display:none}.tiny{font-size:var(--id-type-1);margin:10px 0 0;color:var(--id-muted)}.links{display:flex;gap:var(--id-space-4);align-items:center;flex-wrap:wrap}.textlink{color:var(--id-accent);text-underline-offset:4px}footer{color:var(--id-muted);font-size:var(--id-type-1);margin-top:var(--id-space-7)}
#theme{flex:none;width:var(--id-control);height:var(--id-control);padding:0;border-radius:var(--id-radius);background:var(--id-glass);color:var(--id-accent);border-color:var(--id-border-strong);box-shadow:none}
#theme[aria-pressed=false] .sun,#theme[aria-pressed=true] .moon{display:none}
#theme:hover{background:var(--id-hover)}
@media(max-width:450px){main{padding:var(--id-space-5) var(--id-space-4) var(--id-space-8)}header{margin-bottom:var(--id-space-7)}.card{padding:var(--id-space-5)}.energy span{font-size:var(--id-type-1)}}@media(prefers-reduced-motion:reduce){button,.button{transition:none!important;transform:none!important}}

main{overflow-wrap:anywhere}
.links{max-width:100%}
button,.button,.energy label,.links>*,fieldset,legend,input{min-width:0;max-width:100%}
button,.button{line-height:1.25;text-align:center}
.textlink{display:inline-flex;align-items:center;min-height:var(--id-control)}
.energy input:focus-visible+span{outline:3px solid var(--id-focus);outline-offset:3px}
@media(max-width:450px){
 main{padding-top:var(--id-space-4)}
 header,.intro{margin-bottom:var(--id-space-5)}
 .intro h1,.intro p{margin-bottom:var(--id-space-3)}
 .card{padding:var(--id-space-4)}
 .links{gap:var(--id-space-2)}
 .energy span{font-size:.84rem;padding:6px 2px}
}
#step-form{container-type:inline-size}
@container (width < 14rem) {
 .energy{grid-template-columns:minmax(0,1fr)}
}
@media(max-width:299px){
 main{padding:var(--id-space-3) var(--id-space-2)}
 h1{font-size:1.5rem}
 h2{font-size:1.1rem}
 .intro p{font-size:.9rem}
 .card{padding:var(--id-space-2)}
 button,.button{padding:6px}
 header{gap:4px}
 .brand{font-size:1.35rem;gap:5px}
 .mark{width:20px;height:20px;border-width:4px}
 input{padding:4px}
}
`;
const page = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><link rel="stylesheet" href="/assets/aura-theme.css"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#19192b"><title>Aura — один шаг к цели</title><meta name="description" content="Спокойный способ выбрать один маленький шаг."><style>${pageStyles}</style></head><body><main>
<header><div class="brand"><span class="mark" aria-hidden="true"></span>Aura</div>
<button type="button" id="theme" aria-label="Ночная тема" aria-pressed="false" title="Включить ночную тему">
  <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path class="moon" d="M20.8 14.3A9.2 9.2 0 0 1 9.7 3.2a9 9 0 1 0 11.1 11.1Z"/>
    <g class="sun"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5"/></g>
  </svg>
</button></header>
<section class="intro"><h1>Не всё сразу.<br>Один шаг.</h1><p>Отмечайте настроение и сохраняйте цели в Telegram.</p><div class="links"><a class="button" href="${BOT}?startapp" target="_blank" rel="noopener">Открыть в Telegram</a><a class="textlink" href="${REPO}" target="_blank" rel="noopener">Исходный код</a></div></section>
<section class="card" aria-labelledby="try"><h2 id="try">Какой шаг сделать?</h2>
<form id="step-form"><label for="goal">Что для вас важно?</label><input id="goal" name="goal" maxlength="200" required placeholder="Например, читать чаще" autocomplete="off"><fieldset><legend>Сколько сил сейчас?</legend><div class="energy"><label><input type="radio" name="energy" value="low"><span>Мало</span></label><label><input type="radio" name="energy" value="medium" checked><span>Достаточно</span></label><label><input type="radio" name="energy" value="high"><span>Много</span></label></div></fieldset><button type="submit">Выбрать шаг</button><div class="result" id="step-result" hidden role="status"></div><p class="tiny">Данные этой формы не передаются и не сохраняются.</p></form></section>
<section class="card"><h2>Aura в ChatGPT</h2><p>С вашей подпиской ChatGPT можно подобрать шаг и проверить статус Aura. Связь с личными данными Telegram ещё не подключена.</p></section>
<footer>© Aura · Apache-2.0 · Не медицинский сервис.<br>Шрифт intData Display · <a href="https://intdata.pro/" class="textlink" target="_blank" rel="noopener">intData.pro</a> · <a href="/fonts/intData-Font-License-1.0-0.1.4.txt" class="textlink">Лицензия шрифта</a></footer>
</main><script>${clientScript}</script></body></html>`;
// Only the fixed, licensed files in FONT_DATA may enter this cache.
const fontFiles = new Map();
function fontBytes(name) {
  if (!fontFiles.has(name)) {
    const text = FONT_DATA[name];
    const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(text)
      : Uint8Array.from(atob(text), c => c.charCodeAt(0));
    fontFiles.set(name, bytes);
  }
  return fontFiles.get(name);
}
export default {async fetch(request) {
  const path=new URL(request.url).pathname;
  if(path==="/mcp")return mcp(request);
  if(path==="/assets/aura-theme.css" && typeof AURA_THEME_CSS!=="undefined")return new Response(AURA_THEME_CSS,{headers:{"content-type":"text/css; charset=utf-8","cache-control":"public,max-age=3600"}});
  if(path.startsWith("/fonts/") && typeof FONT_DATA!=="undefined" && Object.hasOwn(FONT_DATA,path.slice(7))){const name=path.slice(7);const bytes=fontBytes(name);return new Response(bytes,{headers:{"content-type":name.endsWith(".woff2")?"font/woff2":"text/plain; charset=utf-8","cache-control":"public,max-age=86400","x-content-type-options":"nosniff"}});}
  if(path==="/healthz")return Response.json({ok:true,telegram_data_connected:false},{headers:{"cache-control":"no-store"}});
  if(path!=="/")return new Response("Not found",{status:404});
  if(request.method!=="GET"&&request.method!=="HEAD")return new Response("Method not allowed",{status:405});
  return new Response(request.method==="HEAD"?null:page,{headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff","referrer-policy":"no-referrer","content-security-policy":typeof SITE_CSP==='string'?SITE_CSP:"default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"}});
}};
