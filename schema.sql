-- HR Holiday Tracker schema (SQLite)

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'employee',   -- 'employee' | 'manager' | 'admin'
  manager_id INTEGER,                       -- FK -> users.id, nullable
  sso_provider TEXT,                        -- 'google' | 'microsoft'
  sso_id TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (manager_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS leave_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,               -- e.g. 'Holiday', 'Sick', 'Unpaid', 'Other'
  color TEXT NOT NULL DEFAULT '#4f7cff',
  default_allowance_days REAL NOT NULL DEFAULT 0,  -- 0 = unlimited / not balance-tracked
  requires_approval INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS balances (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  leave_type_id INTEGER NOT NULL,
  year INTEGER NOT NULL,
  allowance_days REAL NOT NULL DEFAULT 0,
  used_days REAL NOT NULL DEFAULT 0,
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (leave_type_id) REFERENCES leave_types(id),
  UNIQUE (user_id, leave_type_id, year)
);

CREATE TABLE IF NOT EXISTS leave_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  leave_type_id INTEGER NOT NULL,
  start_date TEXT NOT NULL,               -- ISO date (YYYY-MM-DD)
  end_date TEXT NOT NULL,                 -- ISO date (YYYY-MM-DD)
  days_requested REAL NOT NULL,
  half_day TEXT,                          -- 'start' | 'end' | NULL
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'approved' | 'rejected' | 'cancelled'
  manager_comment TEXT,
  decided_by INTEGER,
  decided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (leave_type_id) REFERENCES leave_types(id),
  FOREIGN KEY (decided_by) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_requests_user ON leave_requests(user_id);
CREATE INDEX IF NOT EXISTS idx_requests_status ON leave_requests(status);
CREATE INDEX IF NOT EXISTS idx_balances_user_year ON balances(user_id, year);

-- Seed default leave types (ignored if already present)
INSERT OR IGNORE INTO leave_types (name, color, default_allowance_days, requires_approval) VALUES
  ('Holiday', '#4f7cff', 25, 1),
  ('Sick', '#e0574f', 0, 0),
  ('Unpaid', '#8a8f98', 0, 1),
  ('Other', '#c98a2c', 0, 1);
