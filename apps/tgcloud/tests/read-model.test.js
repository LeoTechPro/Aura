import { test } from 'node:test';
import assert from 'node:assert/strict';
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
