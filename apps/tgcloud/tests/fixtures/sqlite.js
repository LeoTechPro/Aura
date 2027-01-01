import { DatabaseSync } from 'node:sqlite';
import { createAuraService } from '../../tgcloud/lib/service.js';

// SQLite DDL emitted for schema.js by Telegram Serverless during dry-run.
export function setup() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE aura_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL,
      operation TEXT NOT NULL, request_key TEXT NOT NULL, request_digest TEXT NOT NULL,
      day TEXT NOT NULL, item_id TEXT NOT NULL, result_json TEXT NOT NULL,
      delivery INTEGER NOT NULL DEFAULT 0, UNIQUE(owner_id, operation, request_key)
    );
    CREATE INDEX aura_version ON aura_events(owner_id, seq);
    CREATE INDEX aura_daily ON aura_events(owner_id, day, seq);
    CREATE INDEX aura_item ON aura_events(owner_id, item_id, seq);
  `);
  const db = {
    async all(sql, params) { return sqlite.prepare(sql).all(params); },
    async get(sql, params) { return sqlite.prepare(sql).get(params) ?? null; },
    async run(sql, params) {
      const rows = sqlite.prepare(sql).all(params);
      return { rows, rowsAffected: sqlite.prepare('SELECT changes() AS n').get().n };
    },
  };
  const queue = [];
  const tasks = { async enqueue(name, input, options) { queue.push({ name, input, options }); } };
  return { sqlite, db, tasks, queue, a: createAuraService(db, 101, tasks), b: createAuraService(db, 102, tasks) };
}
