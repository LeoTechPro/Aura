import { DomainError } from './logic.js';
import { isOwner } from './store.js';
import { validateAppUrl } from './message.js';

const now = () => Math.floor(Date.now() / 1000);
const unavailable = () => new DomainError('REMINDER_UNAVAILABLE', 503, 'Reminder unavailable.');

// A task contains only an opaque action ID and a receipt number. Its target
// is always derived from the accepted request, never supplied by a client.
export async function schedule(db, tasks, owner, receipt) {
  const { seq, value } = receipt;
  if (!value.enabled) return value;
  const params = { ':seq': seq, ':owner': owner, ':id': value.id };
  const claimed = await db.run(`
    UPDATE aura_events SET delivery = 1
    WHERE owner_id = :owner AND seq = :seq AND item_id = :id AND operation = 'reminder'
      AND delivery = 0 AND seq = (
        SELECT MAX(seq) FROM aura_events WHERE owner_id = :owner AND item_id = :id
      ) RETURNING seq`, params);
  if (!claimed.rows.length) {
    const row = await db.get('SELECT delivery FROM aura_events WHERE owner_id = :owner AND seq = :seq AND item_id = :id', params);
    if (row?.delivery === -1) throw unavailable();
    return value;
  }
  try {
    await tasks.enqueue('reminder', { seq, id: value.id }, { at: value.dueAt });
  } catch {
    // Let an explicit new request try again, without replaying a failed receipt.
    await db.run('UPDATE aura_events SET delivery = -1 WHERE owner_id = :owner AND seq = :seq AND item_id = :id AND delivery = 1', params);
    throw unavailable();
  }
  return value;
}

export async function deliver(db, api, appUrl, input, ctx) {
  const url = validateAppUrl(appUrl);
  if (!url || ctx?.task?.name !== 'reminder' || !Number.isSafeInteger(input?.seq) ||
      input.seq < 1 || typeof input.id !== 'string' || input.id.length !== 36) return;
  // Cancellation, resolution, data erasure or rescheduling invalidates the
  // old task. Claim before sending so a duplicate invocation cannot send twice.
  const result = await db.run(`
    UPDATE aura_events AS r SET delivery = 2
      WHERE r.seq = :seq AND r.item_id = :id AND r.operation = 'reminder' AND r.delivery = 1
        AND json_extract(r.result_json, '$.enabled') = 1
        AND json_extract(r.result_json, '$.dueAt') BETWEEN :now - 3600 AND :now
        AND NOT EXISTS (SELECT 1 FROM aura_events later
          WHERE later.owner_id = r.owner_id AND later.item_id = r.item_id AND later.seq > r.seq)
      RETURNING owner_id`, { ':seq': input.seq, ':id': input.id, ':now': now() });
  const owner = result.rows[0]?.owner_id;
  if (!isOwner(owner)) return;
  await api.sendMessage({
    chat_id: owner,
    text: 'Как прошёл твой шаг? Можно отметить результат в Aura.',
    reply_markup: { inline_keyboard: [[{ text: 'Открыть Aura', web_app: { url } }]] },
  });
}
