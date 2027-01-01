import {clientScript,pageStyles} from "../worker/index.js";
import {readFile,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
const expected={
 "intDataDisplay-Regular.woff2":"2009566ad424a4f91a6a05f319f9b8087ec7796850a26dfcae19cee5db764531",
 "intDataDisplay-Medium.woff2":"8ebb8451a51716e1cf9ea9e475a32776fcffdfe515eeba1114116157b9b1bed0",
 "intDataDisplay-SemiBold.woff2":"3f2752eab75e6d12ff812c1571750a6f15bec78252cc7bef81c2eccfef660c18",
 "intDataDisplay-Bold.woff2":"3379410cba5e342872b3635c1ab43f3db57b79947694545af3d91c273ce8750f",
 "intData-Font-License-1.0-0.1.4.txt":"4890e119bf9223d3a9d42e96ca0d7b1ca993755f014afec2c97fb00a8a03a72e"
};
const data={};
for(const [name,sha] of Object.entries(expected)){
 const file=await readFile(new URL("../assets/fonts/"+name,import.meta.url));
 if(createHash("sha256").update(file).digest("hex")!==sha)throw new Error("Font asset checksum mismatch: "+name);
 data[name]=file.toString("base64");
}
const theme=await readFile(new URL("../assets/aura-theme.css",import.meta.url),"utf8");
const source=await readFile(new URL("../worker/index.js",import.meta.url),"utf8");
const allow = text => "'sha256-"+createHash("sha256").update(text).digest("base64")+"'";
const csp = `default-src 'none'; script-src ${allow(clientScript)}; style-src 'self' ${allow(pageStyles)}; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`;
await writeFile(new URL("../dist/server/index.js",import.meta.url),"const SITE_CSP="+JSON.stringify(csp)+";\nconst FONT_DATA="+JSON.stringify(data)+";\nconst AURA_THEME_CSS="+JSON.stringify(theme)+";\n"+source);
