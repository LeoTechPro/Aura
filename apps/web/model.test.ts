import test from 'node:test';
import assert from 'node:assert/strict';
import { dayLabel, hasRecord, meaningful, localDay, untilTomorrow } from './model.ts';
import { liveApi, ApiError, requestKey } from './api.ts';
test('local date and Russian labels distinguish short and long modes',()=>{
  assert.match(dayLabel('2027-01-01'),/пятница.+1 января/);
  assert.match(dayLabel('2027-01-01',true),/пт.+01.01/);
  assert.match(dayLabel('2026-12-31'),/четверг.+31 декабря/);
  assert.equal(localDay(new Date(2027,0,1,1,0)), '2027-01-01');
});
test('day rollover follows the next local midnight, including daylight saving', t=>{
  const original=process.env.TZ;
  t.after(()=>{if(original===undefined)delete process.env.TZ; else process.env.TZ=original;});
  process.env.TZ='America/New_York';
  assert.equal(untilTomorrow(new Date(2027,0,1,23,59,59,999)),1);
  assert.equal(untilTomorrow(new Date(2027,2,14)),23*3600000);
  assert.equal(untilTomorrow(new Date(2027,10,7)),25*3600000);
});
test('meaningful entry supports any question without treating whitespace as answer',()=>{
  assert.equal(meaningful({day:'2027-01-01'}),false);
  assert.equal(meaningful({day:'2027-01-01',note:'  '}),false);
  assert.equal(meaningful({day:'2027-01-01',mood:'neutral'}),true);
  assert.equal(meaningful({day:'2027-01-01',energy:'low'}),true);
  assert.equal(meaningful({day:'2027-01-01',note:' hello '}),true);
});
test('week gap differs from recorded day with no completed actions',()=>{
  const gap={day:'2027-01-01',mood:null,energy:null,checkinCount:0,doneCount:0,skippedCount:0,pendingCount:0};
  assert.equal(hasRecord(gap),false);
  assert.equal(hasRecord({...gap,energy:'low',checkinCount:1}),true);
});
test('pending-only day is recorded, not shown as a gap',()=>{
  const row={day:'2027-01-01',mood:null,energy:null,checkinCount:0,doneCount:0,skippedCount:0,pendingCount:1};
  assert.equal(hasRecord(row),true);
});
test('the official SDK is the only client transport and no identity accompanies requests',async t=>{
  const calls: Array<[string,object]> = [];
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async()=>{throw new Error('No direct client fetch');};
  const webApp={
    initData:'synthetic-context',
    Serverless:{
      call(name:string,input:object,reply:(err:unknown,value:unknown)=>void) {
        calls.push([name,input]);
        reply(null,{});
      },
    },
  };
  Object.defineProperty(globalThis,'window',{configurable:true,value:{Telegram:{WebApp:webApp}}});
  t.after(()=>{Reflect.deleteProperty(globalThis,'window');globalThis.fetch=originalFetch;});
  const day='2027-01-01', key=requestKey();
  assert.match(key,/^[0-9a-f]{32}$/);
  assert.notEqual(key,requestKey());
  await liveApi.today(day);
  await liveApi.addGoal('Example',key);
  await liveApi.setActionStatus('id','done',key);
  await liveApi.setReminder('id',false,key);
  await liveApi.deletionPreview();
  assert.deepEqual(calls,[
    ['today',{day}],['addGoal',{title:'Example',key}],['setActionStatus',{id:'id',status:'done',key}],
    ['setReminder',{id:'id',enabled:false,key}],['deletionPreview',{}],
  ]);
  assert.ok(!JSON.stringify(calls).includes(webApp.initData));
});
test('missing launch or rejected init data never enters a local session',async t=>{
  const webApp={initData:'',Serverless:{call(_name:string,_input:object,reply:(err:unknown,value:unknown)=>void){
    reply({status:401,description:'private details'},null);
  }}};
  Object.defineProperty(globalThis,'window',{configurable:true,value:{Telegram:{WebApp:webApp}}});
  t.after(()=>Reflect.deleteProperty(globalThis,'window'));
  for(const launch of ['','unsigned']) {
    webApp.initData=launch;
    await assert.rejects(liveApi.today(),(e:unknown)=>e instanceof ApiError&&e.code==='UNAUTHORIZED'&&!e.message.includes('private details'));
  }
});
