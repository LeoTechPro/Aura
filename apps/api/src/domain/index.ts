import type { Action, AuraApi, Checkin, DaySummary, Goal, Today } from '../../../../packages/contracts/index';
import { dayOf, DomainError, invalid, mutationKey, normalizeCheckin, normalizeSuggestion, requiredText, suggest, weekDays } from './logic.ts';
export { DomainError } from './logic.ts';

// Only the already verified authentication principal may be passed here; never
// construct a service from a client-supplied ID. Every statement is owner-bound.
const goalJson = "json_object('id',id,'title',title,'active',json(CASE active WHEN 1 THEN 'true' ELSE 'false' END),'createdAt',created_at)";
const checkinJson = "json_object('id',id,'day',day,'mood',mood,'energy',energy,'note',note,'createdAt',created_at)";
const actionJson = "json_object('id',id,'day',day,'goalId',goal_id,'text',text,'minutes',minutes,'status',status,'createdAt',created_at)";
const errors: Record<string, [number, string]> = {
  GOAL_LIMIT: [409, 'At most three active goals are allowed.'],
  SUGGESTION_CHANGED: [409, 'The suggestion has changed. Refresh and confirm it again.'],
  GOAL_NOT_FOUND: [404, 'Active goal not found.'],
  ACTION_NOT_FOUND: [404, 'Action not found.'],
  ACTION_ALREADY_RESOLVED: [409, 'This action has already been resolved.'],
  WRITE_FAILED: [500, 'The record could not be saved.'],
};
function fail(code: string): never {
  const [status, message] = errors[code] ?? errors.WRITE_FAILED;
  throw new DomainError(code, status, message);
}
function decode<T>(text: string): T { return JSON.parse(text) as T; }
interface JsonRow { value: string }
interface ReceiptRow { payload: string; response: string | null }
interface Receipt { statement: D1PreparedStatement; finish(expression: string, ...args: unknown[]): D1PreparedStatement; guard: string; params: string[]; }

export function createAuraService(db: D1Database, userId: string): AuraApi {
  if (typeof userId !== 'string' || !userId.trim() || userId.length > 256) throw new DomainError('UNAUTHORIZED', 401, 'Authentication required.');
  const statement = (sql: string, ...args: unknown[]) => db.prepare(sql).bind(...args);

  async function mutation<T>(operation: string, key: string, payload: unknown, build: (receipt: Receipt) => D1PreparedStatement[]): Promise<T> {
    key = mutationKey(key);
    const serialized = JSON.stringify(payload), attempt = crypto.randomUUID();
    const params = [userId, operation, key, attempt];
    const guard = 'EXISTS (SELECT 1 FROM aura_mutation_receipts WHERE owner_id=? AND operation=? AND key=? AND attempt=? AND response IS NULL)';
    const receipt: Receipt = {
      statement: statement('INSERT INTO aura_mutation_receipts(owner_id,operation,key,payload,attempt) VALUES(?,?,?,?,?) ON CONFLICT(owner_id,operation,key) DO NOTHING', userId, operation, key, serialized, attempt),
      finish(expression, ...args) {
        return statement(`UPDATE aura_mutation_receipts SET response=${expression} WHERE owner_id=? AND operation=? AND key=? AND attempt=? AND response IS NULL`, ...args, ...params);
      },
      guard,
      params,
    };
    // D1 batch is one SQL transaction: either receipt and mutation are committed
    // together, or neither is. Concurrent keys cannot bypass mutation guards.
    const batch = await db.batch([receipt.statement, ...build(receipt), statement('SELECT payload,response FROM aura_mutation_receipts WHERE owner_id=? AND operation=? AND key=?', userId, operation, key)]);
    const stored = batch.at(-1)?.results?.[0] as unknown as ReceiptRow | undefined;
    if (!stored || !stored.response) return fail('WRITE_FAILED');
    if (stored.payload !== serialized) throw new DomainError('IDEMPOTENCY_CONFLICT', 409, 'This idempotency key was already used with a different payload.');
    const response = decode<T & { error?: string }>(stored.response);
    if (response.error) return fail(response.error);
    return response;
  }

  async function today(value?: string): Promise<Today> {
    const day = dayOf(value);
    const [goalsBatch, checkinsBatch, actionsBatch] = await db.batch<JsonRow>([
      statement(`SELECT ${goalJson} AS value FROM aura_goals WHERE owner_id=? AND active=1 ORDER BY seq`, userId),
      statement(`SELECT ${checkinJson} AS value FROM aura_checkins WHERE owner_id=? AND day=? ORDER BY seq DESC LIMIT 1`, userId, day),
      statement(`SELECT ${actionJson} AS value FROM aura_actions WHERE owner_id=? AND day=? ORDER BY seq`, userId, day),
    ]);
    const goals = goalsBatch.results.map(row => decode<Goal>(row.value));
    const checkin = checkinsBatch.results.length ? decode<Checkin>(checkinsBatch.results[0].value) : null;
    const actions = actionsBatch.results.map(row => decode<Action>(row.value));
    return { day, goals, checkin, suggestion: suggest(checkin?.energy ?? null, goals[0]), actions };
  }

  async function week(value?: string): Promise<DaySummary[]> {
    const days = weekDays(value), start = days[0], end = days[6];
    const [checkins, actions] = await db.batch([
      statement(`WITH daily AS (SELECT day, mood, energy, COUNT(*) OVER (PARTITION BY day) AS checkinCount,
          ROW_NUMBER() OVER (PARTITION BY day ORDER BY seq DESC) AS position
          FROM aura_checkins WHERE owner_id=? AND day BETWEEN ? AND ?)
          SELECT day,mood,energy,checkinCount FROM daily WHERE position=1`, userId, start, end),
      statement(`SELECT day, SUM(CASE WHEN status='done' THEN 1 ELSE 0 END) AS doneCount,
          SUM(CASE WHEN status='skipped' THEN 1 ELSE 0 END) AS skippedCount, SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pendingCount
          FROM aura_actions WHERE owner_id=? AND day BETWEEN ? AND ? GROUP BY day`, userId, start, end),
    ]);
    const checks = new Map((checkins.results as unknown as Pick<DaySummary, 'day' | 'mood' | 'energy' | 'checkinCount'>[]).map(row => [row.day, row]));
    const acts = new Map((actions.results as unknown as Pick<DaySummary, 'day' | 'doneCount' | 'skippedCount' | 'pendingCount'>[]).map(row => [row.day, row]));
    return days.map(day => ({ day, mood: checks.get(day)?.mood ?? null, energy: checks.get(day)?.energy ?? null,
      checkinCount: checks.get(day)?.checkinCount ?? 0, doneCount: acts.get(day)?.doneCount ?? 0, skippedCount: acts.get(day)?.skippedCount ?? 0, pendingCount: acts.get(day)?.pendingCount ?? 0 }));
  }

  return {
    today, week,
    async addGoal(input, key) {
      const title = requiredText(input, 120, 'Goal'), id = crypto.randomUUID(), created = new Date().toISOString();
      return mutation<Goal>('addGoal', key, { title }, r => [
        statement(`INSERT INTO aura_goals(id,owner_id,title,active,created_at)
          SELECT ?,?,?,1,? WHERE ${r.guard} AND (SELECT COUNT(*) FROM aura_goals WHERE owner_id=? AND active=1)<3`, id, userId, title, created, ...r.params, userId),
        r.finish(`COALESCE((SELECT ${goalJson} FROM aura_goals WHERE owner_id=? AND id=?), json_object('error','GOAL_LIMIT'))`, userId, id),
      ]);
    },
    async checkin(input, key) {
      const check = normalizeCheckin(input), id = crypto.randomUUID(), created = new Date().toISOString();
      return mutation<Checkin>('checkin', key, check, r => [
        statement(`INSERT INTO aura_checkins(id,owner_id,day,mood,energy,note,created_at)
          SELECT ?,?,?,?,?,?,? WHERE ${r.guard}`, id, userId, check.day, check.mood, check.energy, check.note, created, ...r.params),
        r.finish(`COALESCE((SELECT ${checkinJson} FROM aura_checkins WHERE owner_id=? AND id=?), json_object('error','WRITE_FAILED'))`, userId, id),
      ]);
    },
    async confirmAction(input, key) {
      const proposed = normalizeSuggestion(input);
      mutationKey(key);
      const id = crypto.randomUUID(), created = new Date().toISOString();
      let matches: string, matchParams: unknown[];
      if (proposed.custom === true) {
        // Explicit custom confirmation may choose any of the owner's active
        // goals or none, not a goal belonging to somebody else (or inactive).
        matches = `(? IS NULL OR EXISTS (SELECT 1 FROM aura_goals WHERE owner_id=? AND id=? AND active=1))`;
        matchParams = [proposed.goalId, userId, proposed.goalId];
      } else {
        const current = await today(proposed.day);
        const valid = Number(proposed.goalId === current.suggestion.goalId && proposed.text === current.suggestion.text && proposed.minutes === current.suggestion.minutes);
        // Guard the state used to form the suggestion in the write transaction:
        // it may have changed since our read. Goal titles are immutable in this MVP.
        matches = `?=1 AND (SELECT id FROM aura_goals WHERE owner_id=? AND active=1 ORDER BY seq LIMIT 1) IS ?
          AND (SELECT energy FROM aura_checkins WHERE owner_id=? AND day=? ORDER BY seq DESC LIMIT 1) IS ?`;
        matchParams = [valid, userId, proposed.goalId, userId, proposed.day, current.checkin?.energy ?? null];
      }
      const missingCode = proposed.custom === true ? 'GOAL_NOT_FOUND' : 'SUGGESTION_CHANGED';
      return mutation<Action>('confirmAction', key, proposed, r => [
        statement(`INSERT INTO aura_actions(id,owner_id,day,goal_id,text,minutes,status,created_at)
          SELECT ?,?,?,?,?,?,'pending',? WHERE ${r.guard} AND ${matches}
          ON CONFLICT DO NOTHING`, id, userId, proposed.day, proposed.goalId, proposed.text, proposed.minutes, created, ...r.params, ...matchParams),
        r.finish(`COALESCE((SELECT ${actionJson} FROM aura_actions WHERE owner_id=? AND day=? AND goal_id IS ? AND text=? AND minutes=? AND status='pending' AND ${matches}), json_object('error',?))`, userId, proposed.day, proposed.goalId, proposed.text, proposed.minutes, ...matchParams, missingCode),
      ]);
    },
    async setActionStatus(input, status, key) {
      const id = requiredText(input, 128, 'Action ID');
      if (status !== 'done' && status !== 'skipped') return invalid('Status must be done or skipped.');
      return mutation<Action>('setActionStatus', key, { id, status }, r => [
        statement(`UPDATE aura_actions SET status=? WHERE owner_id=? AND id=? AND status='pending' AND ${r.guard}`, status, userId, id, ...r.params),
        r.finish(`COALESCE((SELECT CASE WHEN status=? THEN ${actionJson} ELSE json_object('error','ACTION_ALREADY_RESOLVED') END FROM aura_actions WHERE owner_id=? AND id=?), json_object('error','ACTION_NOT_FOUND'))`, status, userId, id),
      ]);
    },
  };
}
