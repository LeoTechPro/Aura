import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dispatch } from '../tgcloud/lib/dispatch.js';
import { setup } from './fixtures/sqlite.js';

test('today uses the indexed owner/day ranges and preserves the ordering of each collection', async t => {
  const { sqlite, a, b, db } = setup(); t.after(() => sqlite.close());
  const day = '2027-01-02';
  const first = await a.addGoal('First', 'one');
  const custom = { day, minutes: 3, goalId: first.id, custom: true, text: 'Open book' };
  await a.confirmAction(custom, 'step-one');
  await a.addGoal('Second', 'two');
  await a.confirmAction({ ...custom, text: 'Read a page' }, 'step-two');
  await a.checkin({ day: '2027-01-01', mood: 'low' }, 'old');
  await b.checkin({ day, mood: 'low' }, 'b');
  await a.checkin({ day, mood: 'good' }, 'a');
  const all = db.all;
  let plan;
  db.all = async (sql, args) => {
    plan = sqlite.prepare('EXPLAIN QUERY PLAN ' + sql).all(args);
    return all(sql, args);
  };
  const view = await a.today(day);
  assert.equal(view.checkin.mood, 'good');
  assert.deepEqual(view.goals.map(g => g.title), ['First', 'Second']);
  assert.deepEqual(view.actions.map(step => step.text), ['Open book', 'Read a page']);
  assert.match(plan[0].detail, /aura_daily .*owner_id=.*day=/);
});

test('dashboard reply uses one dispatch. Retry after failed projection does not append a second event', async t => {
  const { sqlite, db, tasks, b } = setup(); t.after(() => sqlite.close());
  const day = '2027-01-02';
  const invoke = (name, body) => dispatch(name, body, { initData:{ user:{ id:101 } } }, db, tasks);
  const input = { day, mood:'good', note:'private', key:'a', returnDay:day };
  await b.addGoal('Other user', 'a');
  for (const bad of ['2027-01-01', 'invalid', null, 123]) {
    await assert.rejects(invoke('checkin', { ...input, returnDay:bad }), { code:'INVALID_INPUT' });
  }
  await assert.rejects(invoke('today', { day, returnDay:day }), { code:'INVALID_INPUT' });
  await assert.rejects(invoke('erase', { returnDay:day }), { code:'INVALID_INPUT' });
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM aura_events WHERE owner_id = 101').get().n, 0);
  const all = db.all;
  db.all = async () => { throw Error('synthetic read error'); };
  await assert.rejects(invoke('checkin', input));
  db.all = all;
  const result = await invoke('checkin', input);
  assert.equal(result.checkin.mood, 'good');
  assert.equal(result.goals.length, 0);
  const { returnDay, ...original } = input;
  assert.deepEqual(await invoke('checkin', original), result.checkin);
  const ledger = sqlite.prepare('SELECT result_json FROM aura_events WHERE owner_id = 101').all();
  assert.equal(ledger.length, 1);
  assert.deepEqual(JSON.parse(ledger[0].result_json), result.checkin);
});

test('one-tap mood preserves the latest details from the same day and owner', async t => {
  const { sqlite, a, b } = setup(); t.after(() => sqlite.close());
  const day = '2027-01-02', tap = { day, mood:'good', quick:true };
  await a.checkin({ day:'2027-01-01', note:'yesterday' }, 'old');
  await b.checkin({ day, note:'other', energy:'high' }, 'other');
  const first = await a.checkin(tap, 'quick');
  assert.equal(first.energy, null);
  assert.equal(first.note, null);
  await a.checkin({ day, energy:'low', note:'Current note' }, 'details');
  const next = await a.checkin({ ...tap, mood:'great' }, 'another');
  assert.equal(next.note, 'Current note');
  assert.equal(next.energy, 'low');
  assert.equal(next.mood, 'great');
  assert.deepEqual(await a.checkin(tap, 'quick'), first);
  assert.equal((await a.today(day)).checkin.mood, 'great');
  assert.equal((await a.week(day))[6].checkinCount, 3);
  for (const change of [{ quick:false }, { note:'incorrect' }, { energy:null }, { mood:null }]) {
    await assert.rejects(a.checkin({ ...tap, ...change }, 'invalid'), {code:'INVALID_INPUT'});
  }
  assert.equal((await b.today(day)).checkin.note, 'other');
});

test('resolved and skipped ideas are not repeated while a new one is available', async t => {
  const { sqlite, a } = setup(); t.after(() => sqlite.close());
  const day = '2027-01-02', seen = new Set();
  for (let n=0; n<4; n++) {
    const { suggestion } = await a.today(day);
    assert.ok(!seen.has(suggestion.text));
    seen.add(suggestion.text);
    const chosen = await a.confirmAction({day, ...suggestion}, 'choose'+n);
    assert.equal(chosen.status, 'pending');
    await a.setActionStatus(chosen.id,n%2?'skipped':'done','finish'+n);
    if (n===0) await assert.rejects(a.confirmAction({day, ...suggestion}, 'old'), {code:'SUGGESTION_CHANGED'});
  }
  const dayView=await a.today(day);
  assert.deepEqual(dayView.actions.map(x=>x.text),[...seen]);
  assert.equal(dayView.customOnly,true);
  await assert.rejects(a.confirmAction({day,...dayView.suggestion},'exhausted'), {code:'SUGGESTION_CHANGED'});
  const self = await a.confirmAction({day,...dayView.suggestion,custom:true,text:'Read a page'},'custom');
  assert.equal(self.status,'pending');
  assert.equal((await a.today('2027-01-03')).customOnly,undefined);
  assert.deepEqual((await a.today('2027-01-03')).actions, []);
});

test('a simultaneous edit re-reads the latest note before accepting a quick mood', async t=>{
  const { sqlite, a, db } = setup(); t.after(()=>sqlite.close());
  const day='2027-01-02';
  await a.checkin({day,energy:'low',note:'First'},'initial');
  const get=db.get;
  let reads=0;
  db.get=async(sql,args)=>{
    const row=await get(sql,args);
    if(sql.includes("operation = 'checkin'") && ++reads===1) {
      await a.checkin({day,energy:'high',note:'Second'},'other-view');
    }
    return row;
  };
  const value=await a.checkin({day,quick:true,mood:'neutral'},'quick');
  assert.equal(reads,2);
  assert.equal(value.energy,'high');
  assert.equal(value.note,'Second');
  assert.equal(value.mood,'neutral');
  assert.equal((await a.week(day)).at(-1).checkinCount,3);
});

test('the API supplies the complete week, gaps included, across year boundaries', async t=>{
  const { sqlite,a }=setup(); t.after(()=>sqlite.close());
  await a.checkin({day:'2027-01-01',energy:'low'},'new-year');
  const rows=await a.week('2027-01-01');
  assert.deepEqual(rows.map(r=>r.day),['2026-12-26','2026-12-27','2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01']);
  assert.deepEqual(rows.map(r=>r.checkinCount),[0,0,0,0,0,0,1]);
});
