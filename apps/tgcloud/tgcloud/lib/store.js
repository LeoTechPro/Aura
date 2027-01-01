import { DomainError, invalid, mutationKey } from './logic.js';

// The principal is supplied by the verified runtime. Keep it out of all
// client-controlled payloads and include it even on lookups by random ID.
export function isOwner(id) {
  return Number.isSafeInteger(id) && id > 0 && id < 2 ** 52;
}

async function digest(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const result = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(result), n => n.toString(16).padStart(2, '0')).join('');
}

export const conflict = (code) => new DomainError(code, 409, 'State changed.');
export const missing = (code) => new DomainError(code, 404, 'Item not found.');

export function store(db, owner) {
  if (!isOwner(owner)) throw new DomainError('UNAUTHORIZED', 401, 'Open Aura in Telegram.');
  const actor = { ':owner': owner };
  const last = 'SELECT MAX(seq) FROM aura_events WHERE owner_id = :owner';

  // State and its idempotency receipt are one row. The sequence check and
  // insert form a single SQLite statement, including under concurrent calls.
  async function append(operation, key, input, prepare) {
    const params = { ...actor, ':op': operation, ':key': mutationKey(key) };
    const fingerprint = await digest(input);
    for (let attempt = 0; attempt < 6; attempt++) {
      const row = await db.get(`
        SELECT COALESCE((${last}), 0) AS version, e.seq, e.request_digest, e.result_json
        FROM (SELECT 1) LEFT JOIN aura_events e
          ON e.owner_id = :owner AND e.operation = :op AND e.request_key = :key`, params);
      if (row.seq !== null) {
        if (row.request_digest !== fingerprint) throw conflict('IDEMPOTENCY_CONFLICT');
        return { seq: row.seq, value: JSON.parse(row.result_json) };
      }
      let entry;
      try {
        entry = await prepare();
      } catch (error) {
        // A concurrent retry may have supplied the very receipt we need.
        if (error instanceof DomainError &&
            (await db.get(`SELECT COALESCE((${last}), 0) AS v`, actor)).v !== row.version) continue;
        throw error;
      }
      const { value, item = value.id, day = value.day ?? '' } = entry;
      const result = await db.run(`
        INSERT INTO aura_events(owner_id, operation, request_key, request_digest, day, item_id, result_json)
          SELECT :owner, :op, :key, :digest, :day, :item, :value
          WHERE COALESCE((${last}), 0) = :version
          ON CONFLICT(owner_id, operation, request_key) DO NOTHING RETURNING seq`,
        { ...params, ':digest': fingerprint, ':day': day, ':item': item,
          ':value': JSON.stringify(value), ':version': row.version });
      if (result.rows.length) return { seq: result.rows[0].seq, value };
    }
    throw conflict('BUSY');
  }

  async function currentAction(id) {
    const row = await db.get(`
      SELECT operation, result_json FROM aura_events WHERE owner_id = :owner AND item_id = :id
        AND operation IN ('action','resolve') ORDER BY seq DESC LIMIT 1`, { ...actor, ':id': id });
    if (!row) throw missing('ACTION_NOT_FOUND');
    if (row.operation === 'resolve') throw conflict('ACTION_ALREADY_RESOLVED');
    return JSON.parse(row.result_json);
  }

  async function goals() {
    const rows = await db.all(`
      SELECT g.result_json FROM aura_events g WHERE g.owner_id = :owner AND g.day = ''
        AND g.operation = 'goal' AND NOT EXISTS (
          SELECT 1 FROM aura_events a WHERE a.owner_id = :owner AND a.item_id = g.item_id
            AND a.operation = 'archive'
        ) ORDER BY g.seq`, actor);
    return rows.map(row => JSON.parse(row.result_json));
  }

  async function checkinDetails(day) {
    return db.get(`
      SELECT json_extract(result_json, '$.energy') AS energy, json_extract(result_json, '$.note') AS note
      FROM aura_events WHERE owner_id = :owner AND day = :day AND operation = 'checkin'
      ORDER BY seq DESC LIMIT 1`, { ...actor, ':day':day });
  }

  async function daily(day) {
    // All reads for the daily view use the same SQLite snapshot. Only the
    // latest check-in, active goals and latest state for each step are returned.
    // Group the two dates first so SQLite can use aura_daily. Goal and action
    // arrays still follow insertion order within their separate day buckets.
    const rows = await db.all(`
      SELECT e.operation, e.result_json, e.delivery
      FROM aura_events e
      WHERE e.owner_id = :owner AND e.item_id <> '' AND (
        (e.day = '' AND e.operation = 'goal' AND NOT EXISTS (
          SELECT 1 FROM aura_events a WHERE a.owner_id = :owner AND a.item_id = e.item_id
            AND a.operation = 'archive'
        )) OR
        (e.day = :day AND (
          (e.operation = 'checkin' AND e.seq = (
            SELECT MAX(c.seq) FROM aura_events c WHERE c.owner_id = :owner
              AND c.day = :day AND c.operation = 'checkin'
          )) OR
          (e.operation IN ('action','resolve','reminder') AND e.seq = (
            SELECT MAX(t.seq) FROM aura_events t WHERE t.owner_id = :owner
              AND t.item_id = e.item_id AND (t.operation = 'reminder') = (e.operation = 'reminder')
          ))
        ))
      ) AND e.day IN ('', :day)
      ORDER BY e.day, e.seq`, { ...actor, ':day': day });
    const goals = [], actions = [], reminders = new Map();
    let checkin = null;
    for (const row of rows) {
      const value = JSON.parse(row.result_json);
      if (row.operation === 'goal') goals.push(value);
      if (row.operation === 'checkin') checkin = value;
      if (row.operation === 'action' || row.operation === 'resolve') actions.push(value);
      if (row.operation === 'reminder' && row.delivery === 1 && value.enabled) {
        reminders.set(value.id, value.dueAt);
      }
    }
    for (const action of actions) {
      if (action.status === 'pending' && reminders.has(action.id)) action.reminderAt = reminders.get(action.id);
    }
    return { day, goals, checkin, actions };
  }

  async function week(days) {
    const rows = await db.all(`
      WITH daily AS (
        SELECT day, COUNT(CASE WHEN operation = 'checkin' THEN 1 END) AS entries,
          MAX(CASE WHEN operation = 'checkin' THEN seq END) AS latest,
          SUM(operation = 'action') AS steps,
          SUM(CASE WHEN operation = 'resolve' AND json_extract(result_json, '$.status') = 'done' THEN 1 ELSE 0 END) AS done,
          SUM(CASE WHEN operation = 'resolve' AND json_extract(result_json, '$.status') = 'skipped' THEN 1 ELSE 0 END) AS skipped
        FROM aura_events WHERE owner_id = :owner AND day BETWEEN :first AND :last
          AND operation IN ('checkin','action','resolve') AND item_id <> '' GROUP BY day
      )
      SELECT d.*, json_extract(c.result_json, '$.mood') AS mood, json_extract(c.result_json, '$.energy') AS energy
        FROM daily d LEFT JOIN aura_events c ON c.owner_id = :owner AND c.seq = d.latest`,
      { ...actor, ':first': days[0], ':last': days[6] });
    return days.map(day => {
      const row = rows.find(item => item.day === day);
      return { day, mood: row?.mood ?? null, energy: row?.energy ?? null,
        checkinCount: row?.entries ?? 0, doneCount: row?.done ?? 0, skippedCount: row?.skipped ?? 0,
        pendingCount: row ? row.steps - row.done - row.skipped : 0 };
    });
  }

  // Request a confirmation immediately before erasure. Never return the global
  // sequence or any idempotency keys, and reject a stale confirmation.
  async function deletionPreview() {
    const row = await db.get('SELECT seq, request_key FROM aura_events WHERE owner_id = :owner ORDER BY seq DESC LIMIT 1', actor);
    return { version: row?.seq ?? 0, confirmation: row ? await digest([owner, row.seq, row.request_key]) : null };
  }

  async function erase(confirmation) {
    if (typeof confirmation !== 'string' || !/^[0-9a-f]{64}$/.test(confirmation)) invalid('Confirmation required.');
    const current = await deletionPreview();
    if (!current.version) return { erased: true };
    if (current.confirmation !== confirmation) throw conflict('DATA_CHANGED');
    const result = await db.run(`DELETE FROM aura_events WHERE owner_id = :owner AND (${last}) = :version`,
      { ...actor, ':version': current.version });
    if (!result.rowsAffected) throw conflict('DATA_CHANGED');
    return { erased: true };
  }

  return { append, currentAction, goals, checkinDetails, daily, week, deletionPreview, erase };
}
