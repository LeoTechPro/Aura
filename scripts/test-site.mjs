import test from "node:test";
import assert from "node:assert/strict";
import worker,{planStep} from "../worker/index.js";
const req=(method,params={},signed=false)=>new Request("https://aura.example/mcp",{method:"POST",headers:{"content-type":"application/json",...(signed?{"oai-authenticated-user-id":"synthetic"}:{})},body:JSON.stringify({jsonrpc:"2.0",id:9,method,params})});
test("public page links and local-only demo",async()=>{const r=await worker.fetch(new Request("https://aura.example/"));const s=await r.text();assert.equal(r.status,200);assert.match(s,/t.me\/intAuraBot/);assert.match(s,/не передаются и не сохраняются/);assert.match(s,/Связь с личными данными Telegram ещё не подключена/);assert.ok(r.headers.get("content-security-policy"));});
test("discovery and tool list",async()=>{let x=await (await worker.fetch(req("server/discover"))).json();assert.deepEqual(x.result.supportedVersions,["2026-07-28"]);x=await (await worker.fetch(req("tools/list"))).json();assert.equal(x.result.tools.length,2);});
test("anonymous MCP call denied",async()=>{const x=await (await worker.fetch(req("tools/call",{name:"aura_plan_step",arguments:{goal:"test",energy:"low"}}))).json();assert.equal(x.result.isError,true);});
test("signed plans are deterministic and never persisted",async()=>{for(const energy of ["low","medium","high"]){const x=await (await worker.fetch(req("tools/call",{name:"aura_plan_step",arguments:{goal:"read",energy}},true))).json();assert.deepEqual(JSON.parse(x.result.content[0].text),planStep("read",energy));assert.equal(JSON.parse(x.result.content[0].text).stored,false);}});
test("invalid inputs rejected",async()=>{for(const args of [{goal:"",energy:"low"},{goal:"a",energy:"wrong"},{goal:"a".repeat(201),energy:"high"}]){const x=await(await worker.fetch(req("tools/call",{name:"aura_plan_step",arguments:args},true))).json();assert.equal(x.result.isError,true);}});
test("status honest about no connection",async()=>{const x=await(await worker.fetch(req("tools/call",{name:"aura_status"},true))).json();assert.equal(JSON.parse(x.result.content[0].text).telegram_data_connected,false);});
test("no write endpoints",async()=>{const r=await worker.fetch(new Request("https://aura.example/api/save",{method:"POST"}));assert.equal(r.status,404);});

const callRaw = async (body, headers={}) => {
 const request = new Request("https://aura.example/mcp",{method:"POST",headers,body,duplex:"half"});
 return (await worker.fetch(request)).json();
};
test("rejects oversized bodies without waiting for the rest of a stream",async()=>{
 let cancelled=false, reads=0;
 const stream=new ReadableStream({
  pull(c){ reads++; c.enqueue(new Uint8Array(4096).fill(32)); if(reads>20)c.close(); },
  cancel(){cancelled=true;}
 });
 assert.equal((await callRaw(stream)).error.code,-32600);
 assert.ok(cancelled && reads<8);
 assert.equal((await callRaw("{}",{"content-length":"64001"})).error.code,-32600);
 assert.equal((await callRaw(" ".repeat(16001))).error.code,-32600);
});
test("accepts split UTF-8, rejects malformed bytes and structured request ids",async()=>{
 const data=new TextEncoder().encode(JSON.stringify({jsonrpc:"2.0",id:"я",method:"ping"}));
 const stream=new ReadableStream({start(c){for(const b of data)c.enqueue(Uint8Array.of(b));c.close();}});
 assert.equal((await callRaw(stream)).id,"я");
 assert.equal((await callRaw(Uint8Array.of(0xff))).error.code,-32700);
 const x=await callRaw(JSON.stringify({jsonrpc:"2.0",id:{text:"omit"},method:"ping"}));
 assert.equal(x.id,null);
 assert.equal(x.error.code,-32600);
});
test("enforces closed tool schemas, including inherited property names and missing context",async()=>{
 for(const [name,args] of [["aura_status",{owner:"ignored"}],["aura_status",null],["aura_status",[]],
  ["aura_plan_step",{goal:"ok",energy:"low",toString:42}],["aura_plan_step",{goal:"ok",energy:"constructor"}]]) {
   const x=await (await worker.fetch(req("tools/call",{name,arguments:args},true))).json();
   assert.equal(x.result.isError,true);
 }
 const body=JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"aura_status"}});
 assert.equal((await callRaw(body,{"oai-authenticated-user-id":"  "})).result.isError,true);
});
