import { table, integer, text, unique, index } from 'sdk/db';

// Each accepted command and its receipt share one SQLite row. An empty item_id
// is a receipt only, e.g. when another request already selected the same step.
export const events = table('aura_events', {
  seq: integer('seq').primaryKey({ autoIncrement: true }),
  owner: integer('owner_id').notNull(),
  operation: text('operation').notNull(),
  key: text('request_key').notNull(),
  digest: text('request_digest').notNull(),
  day: text('day').notNull(),
  item: text('item_id').notNull(),
  result: text('result_json').notNull(),
  delivery: integer('delivery').notNull().default(0),
}, t => ({
  receipt: unique('aura_receipt').on(t.owner, t.operation, t.key),
  version: index('aura_version').on(t.owner, t.seq),
  daily: index('aura_daily').on(t.owner, t.day, t.seq),
  item: index('aura_item').on(t.owner, t.item, t.seq),
}));
