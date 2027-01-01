import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup } from './fixtures/sqlite.js';
import { dispatch } from '../tgcloud/lib/dispatch.js';
import { deliver } from '../tgcloud/lib/reminders.js';
import { createAuraService } from '../tgcloud/lib/service.js';

const day = '2027-01-01';
const url = 'https://aura.example.org/';
const context = { task: { name: 'reminder' } };
const principal = id => ({ initData: { user: { id } } });
const rejects = (promise, code) => assert.rejects(promise, error => error.code === code);
const local = t => {
  const fixture = setup();
  t.after(() => fixture.sqlite.close());
  return fixture;
};
const create = async actor => actor.confirmAction({ day, ...(await actor.today(day)).suggestion }, 'step');

test('only verified initData.user can select the owner, including a large Telegram ID', async t => {
  const { db, tasks } = local(t);
  const exec = (ctx, input = { day }) => dispatch('today', input, ctx, db, tasks);
  for (const ctx of [null, {}, { user: { id: 101 } }, { initData: { user: { id: 101, is_bot: true } } },
    ...[undefined, null, -1, 0, '101', 1.5, 2 ** 52].map(principal)]) {
    await rejects(exec(ctx), 'UNAUTHORIZED');
  }
  for (const key of ['owner', 'owner_id', 'user', 'chat_id', 'initData', 'auth_date', 'constructor', '__proto__']) {
    await rejects(exec(principal(101), { day, [key]: 102 }), 'INVALID_INPUT');
  }
  for (const body of [null, [], true, 1, 'day']) await rejects(exec(principal(101), body), 'INVALID_INPUT');
  await rejects(dispatch('constructor', {}, principal(101), db, tasks), 'INVALID_INPUT');
  const owner = principal(2 ** 52 - 1);
  const goal = await dispatch('addGoal', { title: 'Читать', key: 'goal' }, owner, db, tasks);
  assert.deepEqual((await exec(owner)).goals, [goal]);
  assert.deepEqual((await exec(principal(101))).goals, []);
  assert.doesNotMatch(JSON.stringify(await exec(owner)), /owner_id|request_key|request_digest|telegramId/);
});

test('read-only calls leave no records and restart works without in-memory state', async t => {
  const { sqlite, db, a, b } = local(t);
  await Promise.all([a.today(day), a.week(day), b.today(day), b.week(day), a.deletionPreview()]);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM aura_events').get().n, 0);
  await a.addGoal('A', 'g');
  await a.checkin({ day, energy: 'medium' }, 'check');
  await b.checkin({ day, energy: 'high' }, 'check');
  const action = await create(a);
  const reopened = createAuraService(db, 101);
  assert.deepEqual(await reopened.today(day), await a.today(day));
  assert.equal((await reopened.today(day)).actions[0].minutes, 8);
  assert.equal((await b.today(day)).suggestion.minutes, 15);
  assert.equal((await b.today(day)).actions.length, 0);
  await reopened.setActionStatus(action.id, 'done', 'ok');
  assert.equal((await a.week(day)).at(-1).doneCount, 1);
  assert.equal((await b.week(day)).at(-1).doneCount, 0);
});

test('concurrent goal limit, archival and competing terminal commands remain atomic', async t => {
  const { a, b } = local(t);
  const results = await Promise.allSettled(Array.from({ length: 5 }, (_, i) => a.addGoal('g' + i, 'key' + i)));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 3);
  assert.ok(results.filter(r => r.status === 'rejected').every(r => r.reason.code === 'GOAL_LIMIT'));
  const [goal] = (await a.today(day)).goals;
  await rejects(b.archiveGoal(goal.id, 'archive'), 'GOAL_NOT_FOUND');
  await a.archiveGoal(goal.id, 'archive');
  await a.addGoal('replacement', 'new');
  assert.equal((await a.today(day)).goals.length, 3);
  const action = await create(a);
  const attempts = await Promise.allSettled(['done','skipped'].map(s => a.setActionStatus(action.id, s, s)));
  assert.equal(attempts.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(attempts.find(r => r.status === 'rejected').reason.code, 'ACTION_ALREADY_RESOLVED');
  const row = (await a.week(day)).at(-1);
  assert.equal(row.doneCount+row.skippedCount, 1);
  assert.equal(row.pendingCount, 0);
});

test('each notification requires opt-in, targets only its owner and carries no journal text', async t => {
  const { a, b, queue, db } = local(t);
  await a.addGoal('Private text', 'goal');
  const action = await create(a);
  assert.equal(queue.length, 0);
  await rejects(b.setReminder(action.id, true, 'on'), 'ACTION_NOT_FOUND');
  await rejects(a.setReminder(action.id, 'yes', 'on'), 'INVALID_INPUT');
  const [first, retry] = await Promise.all([a.setReminder(action.id, true, 'on'), a.setReminder(action.id, true, 'on')]);
  assert.deepEqual(first, retry);
  assert.equal(queue.length, 1);
  const job = queue[0];
  assert.equal(job.name, 'reminder');
  assert.equal(job.options.at, first.dueAt);
  assert.deepEqual(Object.keys(job.input).sort(), ['id','seq']);
  assert.equal((await a.today(day)).actions[0].reminderAt, first.dueAt);
  const sent = [], api = { async sendMessage(message) { sent.push(message); } };
  const send = () => deliver(db, api, url, job.input, context);
  await send();
  assert.equal(sent.length, 0);
  t.mock.method(Date, 'now', () => first.dueAt * 1000);
  await deliver(db, api, url, job.input, {});
  await deliver(db, api, url, { ...job.input, id: crypto.randomUUID() }, context);
  assert.equal(sent.length, 0);
  await Promise.all([send(), send()]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].chat_id, 101);
  assert.equal(sent[0].reply_markup.inline_keyboard[0][0].web_app.url, url);
  assert.ok(!JSON.stringify(sent[0]).includes('Private text'));
  assert.equal((await a.today(day)).actions[0].reminderAt, undefined);
});

test('cancellation, rescheduling, completion, expired reminders and erasure invalidate pending tasks', async t => {
  const sent = [], api = { async sendMessage(msg) { sent.push(msg); } };
  let clock = Date.now();
  t.mock.method(Date, 'now', () => clock);
  for (const reason of ['cancel','reschedule','done','expired','erase']) {
    const { a, queue, db } = local(t);
    const action = await create(a);
    const reminder = await a.setReminder(action.id, true, 'on');
    if (reason === 'cancel') await a.setReminder(action.id, false, 'off');
    if (reason === 'reschedule') await a.setReminder(action.id, true, 'again');
    if (reason === 'done') await a.setActionStatus(action.id, 'done', 'finish');
    if (reason === 'erase') await a.erase((await a.deletionPreview()).confirmation);
    clock = (reminder.dueAt + (reason==='expired' ? 3601 : 0)) * 1000;
    await deliver(db, api, url, queue[0].input, context);
    assert.deepEqual(sent, []);
  }
});

test('failed enqueue can be explicitly retried and is never displayed as saved', async t => {
  const { a, queue, tasks } = local(t);
  const action = await create(a);
  const enqueue = tasks.enqueue;
  tasks.enqueue = async () => { throw new Error('test refusal'); };
  await rejects(a.setReminder(action.id, true, 'first'), 'REMINDER_UNAVAILABLE');
  assert.equal((await a.today(day)).actions[0].reminderAt, undefined);
  tasks.enqueue = enqueue;
  await rejects(a.setReminder(action.id, true, 'first'), 'REMINDER_UNAVAILABLE');
  await a.setReminder(action.id, true, 'second');
  assert.equal(queue.length, 1);
});

test('per-owner erasure requires a current confirmation and never removes new or foreign rows', async t => {
  const { a, b } = local(t);
  assert.deepEqual(await a.deletionPreview(), { confirmation: null });
  await a.addGoal('A', 'same-key');
  await b.addGoal('B', 'same-key');
  const before = (await a.deletionPreview()).confirmation;
  await rejects(a.erase(null), 'INVALID_INPUT');
  await rejects(b.erase(before), 'DATA_CHANGED');
  await a.checkin({ day, note: 'new' }, 'check');
  await rejects(a.erase(before), 'DATA_CHANGED');
  const current = (await a.deletionPreview()).confirmation;
  assert.deepEqual(await a.erase(current), { erased:true });
  assert.deepEqual(await a.erase(current), { erased:true });
  assert.equal((await a.today(day)).checkin, null);
  assert.ok((await a.week(day)).every(r => !r.checkinCount));
  assert.equal((await b.today(day)).goals[0].title, 'B');
  await a.addGoal('A', 'same-key');
  await rejects(a.erase(current), 'DATA_CHANGED');
  assert.equal((await a.today(day)).goals.length, 1);
});
