-- Canonical owner-scoped records. All identifiers are opaque application IDs.
CREATE TABLE aura_goals (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  UNIQUE (owner_id, id)
);
CREATE INDEX aura_goals_owner ON aura_goals(owner_id, active, seq);

CREATE TABLE aura_checkins (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  owner_id TEXT NOT NULL,
  day TEXT NOT NULL CHECK (length(day) = 10),
  mood TEXT CHECK (mood IN ('low', 'uneasy', 'neutral', 'good', 'great')),
  energy TEXT CHECK (energy IN ('low', 'medium', 'high')),
  note TEXT CHECK (length(note) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  CHECK (mood IS NOT NULL OR energy IS NOT NULL OR note IS NOT NULL)
);
CREATE INDEX aura_checkins_owner_day ON aura_checkins(owner_id, day, seq DESC);

CREATE TABLE aura_actions (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  owner_id TEXT NOT NULL,
  day TEXT NOT NULL CHECK (length(day) = 10),
  goal_id TEXT,
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 240),
  minutes INTEGER NOT NULL CHECK (minutes BETWEEN 1 AND 60),
  status TEXT NOT NULL CHECK (status IN ('pending', 'done', 'skipped')),
  created_at TEXT NOT NULL,
  FOREIGN KEY (owner_id, goal_id) REFERENCES aura_goals(owner_id, id)
);
CREATE INDEX aura_actions_owner_day ON aura_actions(owner_id, day, seq);
CREATE UNIQUE INDEX aura_actions_pending_unique ON aura_actions(owner_id, day, COALESCE(goal_id, ''), text, minutes) WHERE status = 'pending';

-- A receipt is filled in the same D1 batch transaction as the mutation, and
-- preserves its original response even if the underlying object later changes.
CREATE TABLE aura_mutation_receipts (
  owner_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  key TEXT NOT NULL CHECK (length(key) BETWEEN 1 AND 128),
  payload TEXT NOT NULL,
  attempt TEXT NOT NULL,
  response TEXT,
  PRIMARY KEY (owner_id, operation, key)
);
