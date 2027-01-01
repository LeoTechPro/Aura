import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DomainError, dayOf, suggest, weekDays } from '../tgcloud/lib/logic.js';
import { setup } from './fixtures/sqlite.js';

const code = (expected) => (error) => error instanceof DomainError && error.code === expected;

test('validates calendar dates and returns seven inclusive chronological UTC dates', () => {
  assert.equal(dayOf('2028-02-29'), '2028-02-29');
  for (const bad of ['2027-02-29', '2027-04-31', '2027-00-01', '2027-01-1', '2027-01-01T00:00:00Z', '0000-01-01', '']) assert.throws(() => dayOf(bad), code('INVALID_INPUT'));
  assert.deepEqual(weekDays('2027-01-03'), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
  assert.equal(dayOf(), new Date().toISOString().slice(0, 10));
});

test('goal/missing check-in/deterministic suggestion, real SQLite owner isolation and exact retries', async t => {
  const { sqlite, a, b } = setup(); t.after(() => sqlite.close());
  const day = '2027-01-01';
  const empty = await a.today(day);
  assert.equal(empty.checkin, null); assert.equal(empty.goals.length, 0); assert.equal(empty.suggestion.goalId, null);
  assert.equal(empty.suggestion.minutes, 5);
  const first = await a.addGoal("Write 'one' page", 'goal-1');
  assert.equal(first.active, true);
  assert.equal(first.title, "Write 'one' page");
  assert.deepEqual(await a.addGoal("Write 'one' page", 'goal-1'), first);
  await assert.rejects(a.addGoal('different', 'goal-1'), code('IDEMPOTENCY_CONFLICT'));
  const foreign = await b.addGoal('Read', 'goal-1');
  assert.notEqual(foreign.id, first.id);
  const [two, three] = await Promise.all([a.addGoal('second', 'goal-2'), a.addGoal('third', 'goal-3')]);
  assert.ok(two.id && three.id);
  await assert.rejects(a.addGoal('fourth', 'goal-4'), code('GOAL_LIMIT'));
  assert.equal((await a.today(day)).goals.length, 3);
  assert.equal((await b.today(day)).goals.length, 1);
  await assert.rejects(a.checkin({ day }, 'empty'), code('INVALID_INPUT'));
  await assert.rejects(a.checkin({ day: '2027-02-29', mood: 'neutral' }, 'bad'), code('INVALID_INPUT'));
  const input = { day, mood: 'good', energy: 'low' };
  const check = await a.checkin(input, 'check-1');
  assert.equal(check.note, null);
  assert.deepEqual(await a.checkin(input, 'check-1'), check);
  await assert.rejects(a.checkin({ ...input, energy: 'high' }, 'check-1'), code('IDEMPOTENCY_CONFLICT'));
  const current = await a.today(day);
  assert.deepEqual(current.checkin, check);
  assert.deepEqual(current.suggestion, suggest('low', first));
  assert.equal(current.suggestion.minutes, 3);
  assert.equal((await b.today(day)).checkin, null);
  assert.equal((await b.today(day)).suggestion.goalId, foreign.id);
  assert.equal((await a.week(day)).at(-1)?.checkinCount, 1);
  assert.deepEqual((await b.week(day)).at(-1), { day, mood: null, energy: null, checkinCount: 0, doneCount: 0, skippedCount: 0, pendingCount: 0 });
});

test('confirmation is explicit, never stale or cross-owner, and status mutation cannot overwrite a result', async t => {
  const { sqlite, a, b } = setup(); t.after(() => sqlite.close());
  const day = '2027-01-01';
  const goal = await a.addGoal('Learn', 'g');
  const prior = (await a.today(day)).suggestion;
  const checkin = await a.checkin({ day, energy: 'high' }, 'c');
  assert.equal(checkin.mood, null);
  await assert.rejects(a.confirmAction({ day, ...prior }, 'stale'), code('SUGGESTION_CHANGED'));
  const suggestion = (await a.today(day)).suggestion;
  assert.equal(suggestion.goalId, goal.id);
  assert.equal(suggestion.minutes, 15);
  await assert.rejects(b.confirmAction({ day, ...suggestion }, 'foreign'), code('SUGGESTION_CHANGED'));
  await assert.rejects(a.confirmAction({ day, ...suggestion, text: 'Not proposed' }, 'custom'), code('SUGGESTION_CHANGED'));
  assert.equal((await a.today(day)).actions.length, 0);
  const [action, duplicate] = await Promise.all([a.confirmAction({ day, ...suggestion }, 'explicit'), a.confirmAction({ day, ...suggestion }, 'separate-key')]);
  assert.equal(action.status, 'pending'); assert.deepEqual(action, duplicate);
  assert.equal((await a.today(day)).actions.length, 1);
  await assert.rejects(b.setActionStatus(action.id, 'done', 'done'), code('ACTION_NOT_FOUND'));
  const resolved = await a.setActionStatus(action.id, 'done', 'done');
  assert.equal(resolved.status, 'done');
  assert.deepEqual(await a.setActionStatus(action.id, 'done', 'done'), resolved);
  await assert.rejects(a.setActionStatus(action.id, 'skipped', 'done'), code('IDEMPOTENCY_CONFLICT'));
  await assert.rejects(a.setActionStatus(action.id, 'skipped', 'skip-new-key'), code('ACTION_ALREADY_RESOLVED'));
  await a.checkin({ day, note: 'Later note' }, 'note');
  assert.deepEqual(await a.confirmAction({ day, ...suggestion }, 'explicit'), action);  // original pending receipt
  const noEnergy = (await a.today(day));
  assert.equal(noEnergy.checkin?.energy, null); assert.equal(noEnergy.suggestion.minutes, 5);
  const second = await a.confirmAction({ day, ...noEnergy.suggestion }, 'next');
  await a.setActionStatus(second.id, 'skipped', 'skip');
  assert.deepEqual((await a.week(day)).at(-1), { day, mood: null, energy: null, checkinCount: 2, doneCount: 1, skippedCount: 1, pendingCount: 0 });
  assert.deepEqual((await a.week(day))[0], { day: '2026-12-26', mood: null, energy: null, checkinCount: 0, doneCount: 0, skippedCount: 0, pendingCount: 0 });
  assert.equal((await b.today(day)).actions.length, 0);
});

test('no-goal proposal works without inventing personal observations; bound input validation', async t => {
  const { sqlite, a } = setup(); t.after(() => sqlite.close());
  const day = '2027-01-01';
  const suggestion = (await a.today(day)).suggestion;
  const action = await a.confirmAction({ day, ...suggestion }, 'confirm');
  assert.equal(action.goalId, null);
  assert.equal(action.status, 'pending');
  await assert.rejects(a.addGoal('x'.repeat(121), 'long'), code('INVALID_INPUT'));
  await assert.rejects(a.checkin({ day, note: 'x'.repeat(501) }, 'long'), code('INVALID_INPUT'));
  await assert.rejects(a.addGoal('good', '\n'), code('INVALID_INPUT'));
  await assert.rejects(a.checkin({ day, mood: 'bogus' }, 'bad'), code('INVALID_INPUT'));
  await assert.rejects(a.confirmAction({ ...suggestion, day, minutes: -1 }, 'bad'), code('INVALID_INPUT'));
});

test('statement failures do not leave partial records or unusable idempotency keys', async t => {
  const { sqlite, a } = setup(); t.after(() => sqlite.close());
  const input = { day: '2027-01-01', note: 'Synthetic note' };
  sqlite.exec(`CREATE TRIGGER fail_receipt BEFORE INSERT ON aura_events BEGIN SELECT RAISE(ABORT, 'synthetic rollback'); END;`);
  await assert.rejects(a.checkin(input, 'retry-after-failure'), /synthetic rollback/);
  assert.equal((await a.today(input.day)).checkin, null);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM aura_events').get()?.n, 0);
  sqlite.exec('DROP TRIGGER fail_receipt');
  const [first, retried] = await Promise.all([a.checkin(input, 'retry-after-failure'), a.checkin(input, 'retry-after-failure')]);
  assert.deepEqual(first, retried);
  assert.equal((await a.week(input.day)).at(-1)?.checkinCount, 1);
});

test('User-defined custom action requires explicit flag and an active owned goal or null', async t => {
  const { sqlite, a, b } = setup(); t.after(() => sqlite.close());
  const day = '2027-01-01';
  await a.addGoal('Первый', 'g1');
  const goal = await a.addGoal('Второй', 'g2');
  const foreign = await b.addGoal('Чужая цель', 'g');
  const custom = { day, goalId: goal.id, text: 'Прочитать одну страницу.', minutes: 7, custom: true };
  const defaultInput = { day, goalId: goal.id, text: custom.text, minutes: 7 };
  await assert.rejects(a.confirmAction(defaultInput, 'no-explicit-custom'), code('SUGGESTION_CHANGED'));
  await assert.rejects(a.confirmAction({ ...custom, custom: false }, 'false-custom'), code('INVALID_INPUT'));
  await assert.rejects(a.confirmAction({ ...custom, goalId: foreign.id }, 'cross-owner'), code('GOAL_NOT_FOUND'));
  const accepted = await a.confirmAction(custom, 'custom-yes');
  assert.equal(accepted.text, custom.text);
  assert.equal(accepted.minutes, 7);
  assert.equal(accepted.status, 'pending');
  assert.equal(accepted.goalId, goal.id);
  assert.deepEqual(await a.confirmAction(custom, 'custom-yes'), accepted);
  await assert.rejects(a.confirmAction(defaultInput, 'custom-yes'), code('IDEMPOTENCY_CONFLICT'));
  const noGoal = await a.confirmAction({ ...custom, goalId: null }, 'custom-null');
  assert.equal(noGoal.goalId, null);
  await a.archiveGoal(goal.id, 'archive-2');
  await assert.rejects(a.confirmAction({ ...custom, text: 'Новый шаг' }, 'custom-inactive-new'), code('GOAL_NOT_FOUND'));
  assert.deepEqual(await a.confirmAction(custom, 'custom-yes'), accepted); // past receipt stays stable
  assert.equal((await b.today(day)).actions.length, 0);
  assert.equal((await a.today(day)).actions.length, 2);
});
