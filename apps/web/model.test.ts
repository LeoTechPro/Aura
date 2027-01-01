import test from 'node:test';
import assert from 'node:assert/strict';
import { daysEnding, hasRecord, meaningful, localDay, weekRows } from './model.ts';
import { createDemoApi, createGuestApi, liveApi, ApiError } from './api.ts';
test('date groups span exactly seven calendar days across month/year',()=>{
  assert.deepEqual(daysEnding('2027-01-01'),['2026-12-26','2026-12-27','2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01']);
  assert.equal(localDay(new Date(2027,0,1,1,0)), '2027-01-01');
});
test('meaningful entry supports any question without treating whitespace as answer',()=>{
  assert.equal(meaningful({day:'2027-01-01'}),false);
  assert.equal(meaningful({day:'2027-01-01',note:'  '}),false);
  assert.equal(meaningful({day:'2027-01-01',mood:'neutral'}),true);
  assert.equal(meaningful({day:'2027-01-01',energy:'low'}),true);
  assert.equal(meaningful({day:'2027-01-01',note:' hello '}),true);
});
test('week gap differs from recorded day with no completed actions',()=>{
  const results=weekRows('2027-01-01',[{day:'2027-01-01',mood:null,energy:'low',checkinCount:1,doneCount:0,skippedCount:0,pendingCount:0}]);
  assert.equal(results.length,7);assert.equal(hasRecord(results[0]!),false);assert.equal(hasRecord(results[6]!),true);
});
test('isolated demo flows checkin to confirm and completion without network, retry idempotency',async()=>{
  const api=createDemoApi(), day=localDay();
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async()=>{throw new Error('Demo must never access network');};
  try{
    const first=await api.today(day);assert.equal(first.checkin,null);
    await assert.rejects(api.checkin({day},'empty'),ApiError);
    const checkin=await api.checkin({day,mood:'neutral',energy:'low'},'checkin');
    assert.deepEqual(await api.checkin({day,mood:'neutral',energy:'low'},'checkin'),checkin);
    const current=await api.today(day);assert.equal(current.suggestion.minutes,3);assert.equal(current.actions.length,0);
    const action=await api.confirmAction({...current.suggestion,day},'action');
    assert.deepEqual(await api.confirmAction({...current.suggestion,day},'action'),action);
    await api.setActionStatus(action.id,'done','done');
    assert.equal((await api.today(day)).actions.length,1);
    assert.equal((await api.week(day)).at(-1)?.doneCount,1);
    assert.equal((await createDemoApi().today(day)).actions.length,0);
    await api.addGoal('Example A','goal-a');await api.addGoal('Example B','goal-b');
    await assert.rejects(api.addGoal('Example C','goal-c'),ApiError);
  }finally{globalThis.fetch=originalFetch;}
});
test('guest sessions start empty, use the same energy rule as the Worker and never sync', async()=>{
  const first=createGuestApi(), day=localDay();
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async()=>{throw new Error('Guest mode must not call a server');};
  try{
    assert.deepEqual((await first.today()).goals,[]);
    assert.ok((await first.week()).every(row=>!hasRecord(row)));
    const goal=await first.addGoal('Прочитать рассказ','goal');
    await first.checkin({day,mood:'neutral',energy:'low'},'checkin');
    const {suggestion}=await first.today();
    assert.equal(suggestion.minutes,3);
    assert.equal(suggestion.goalId,goal.id);
    assert.ok(suggestion.text.includes(goal.title));
    const action=await first.confirmAction({...suggestion,day},'confirm');
    await first.setActionStatus(action.id,'done','finish');
    assert.equal((await first.week()).at(-1)?.doneCount,1);
    const next=createGuestApi();
    assert.deepEqual((await next.today()).goals,[]);
    assert.ok((await next.week()).every(row=>!hasRecord(row)));
  }finally{globalThis.fetch=originalFetch;}
});
test('live writes include idempotency and same-origin credentials, no read mutation',async()=>{
  const originalFetch=globalThis.fetch;const calls:Array<[RequestInfo|URL,RequestInit|undefined]>=[];
  globalThis.fetch=async (url,options)=>{calls.push([url,options]);return new Response('{}',{headers:{'Content-Type':'application/json'}});};
  try{
    await liveApi.today('2027-01-01');await liveApi.addGoal('Example','123');await liveApi.setActionStatus('action/id','done','456');
    assert.equal(calls[0]?.[0],'/api/today?day=2027-01-01');assert.equal(calls[0]?.[1]?.method,'GET');
    assert.equal(calls[1]?.[1]?.credentials,'same-origin');assert.equal(new Headers(calls[1]?.[1]?.headers).get('Idempotency-Key'),'123');
    assert.equal(calls[2]?.[0],'/api/actions/action%2Fid');assert.equal(calls[2]?.[1]?.method,'PATCH');
    assert.equal(new Headers(calls[2]?.[1]?.headers).get('Idempotency-Key'),'456');
  }finally{globalThis.fetch=originalFetch;}
});

test('pending-only day is recorded, not shown as a gap',()=>{
  const row=weekRows('2027-01-01',[{day:'2027-01-01',mood:null,energy:null,checkinCount:0,doneCount:0,skippedCount:0,pendingCount:1}]).at(-1)!;
  assert.equal(hasRecord(row),true);
});
