import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import worker from "../dist/server/index.js";
const origin="https://aura.example";
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
test("public font routes match original licensed WOFF2 assets byte for byte",async()=>{
 for(const name of ["intDataDisplay-Regular.woff2","intDataDisplay-Medium.woff2","intDataDisplay-SemiBold.woff2","intDataDisplay-Bold.woff2","intData-Font-License-1.0-0.1.4.txt"]){
  const res=await worker.fetch(new Request(origin+"/fonts/"+name));
  const local=await readFile(new URL("../assets/fonts/"+name,import.meta.url));
  assert.equal(res.status,200);assert.equal(sha(Buffer.from(await res.arrayBuffer())),sha(local));
 }
});
test("font attribution and local theme assets on page",async()=>{
 const res=await worker.fetch(new Request(origin));const html=await res.text();
 assert.match(html,/href="https:\/\/intdata.pro\//);assert.match(html,/Лицензия шрифта/);assert.match(res.headers.get("content-security-policy"),/font-src 'self'/);
 const css=await (await worker.fetch(new Request(origin+"/assets/aura-theme.css"))).text();assert.match(css,/intData Display/);assert.match(css,/--id-control:44px/);assert.match(css,/prefers-color-scheme:dark/);
});
function luminance(hex){const rgb=hex.match(/../g).map(x=>parseInt(x,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;}
function ratio(a,b){const x=luminance(a.slice(1)),y=luminance(b.slice(1));return(Math.max(x,y)+.05)/(Math.min(x,y)+.05);}
test("Aura night and day text and action contrast",async()=>{
 const css=await readFile(new URL("../assets/aura-theme.css",import.meta.url),"utf8");
 const palettes=css.split("--id-bg:").slice(1).map(x=>Object.fromEntries([...("--id-bg:"+x).matchAll(/--id-([a-z-]+):\s*(#[0-9a-f]{6})(?:;|\b)/gi)].map(m=>[m[1],m[2]])));
 assert.equal(palettes.length,3);
 for(const p of palettes)for(const [a,b] of [["text","bg"],["text","surface"],["muted","bg"],["muted","surface"],["on-primary","primary"],["on-accent","accent"]])assert.ok(ratio(p[a],p[b])>=4.5,a+" "+b+" "+ratio(p[a],p[b]));
});
test("font cache is bounded to bundled names and response bytes are independent",async()=>{
 const req=name=>worker.fetch(new Request(origin+'/fonts/'+name));
 const first=new Uint8Array(await (await req('intDataDisplay-Regular.woff2')).arrayBuffer());
 first.fill(0);
 const next=new Uint8Array(await (await req('intDataDisplay-Regular.woff2')).arrayBuffer());
 assert.equal(Buffer.from(next.slice(0,4)).toString(),'wOF2');
 for (const name of ['toString','__proto__','unknown.woff2']) assert.equal((await req(name)).status,404);
});
test("inline script and style match the exact policy hashes with no broad inline permission", async()=>{
 const response=await worker.fetch(new Request(origin));
 const csp=response.headers.get("content-security-policy");
 assert.ok(csp && !csp.includes("unsafe-inline"));
 const html=await response.text();
 for (const m of html.matchAll(/<(script|style)>([\s\S]+?)<\/\1>/g)){
   const hash=createHash("sha256").update(m[2]).digest("base64");
   assert.ok(csp.includes("'sha256-"+hash+"'"));
 }
 assert.equal((html.match(/<script>/g)||[]).length,1);
});

test("the header has one accessible day/night toggle",async()=>{
 const html=await (await worker.fetch(new Request(origin))).text();
 const header=html.match(/<header>([\s\S]*?)<\/header>/)[1];
 assert.equal((header.match(/<button\b/g)||[]).length,1);
 assert.match(header,/id="theme" aria-label="Ночная тема" aria-pressed="false"/);
 assert.match(header,/aria-hidden="true"/);
 assert.doesNotMatch(header,/data-theme=|role="group"/);
});
