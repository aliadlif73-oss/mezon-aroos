-- Isolated sales-only Telegram pairing and recorded-call AI reports.
-- No use of salon managers' Telegram chats and no direct access to salon customer data.
CREATE TABLE IF NOT EXISTS sales_call_bot_links (
 marketer_id TEXT PRIMARY KEY REFERENCES marketers(id),
 code_hash TEXT,
 expires_at INTEGER,
 chat_id TEXT UNIQUE,
 linked_at INTEGER
);
CREATE TABLE IF NOT EXISTS sales_call_reports (
 id TEXT PRIMARY KEY,
 marketer_id TEXT NOT NULL REFERENCES marketers(id),
 chat_id TEXT NOT NULL,
 telegram_message_id INTEGER NOT NULL,
 telegram_file_unique_id TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'received',
 duration_seconds INTEGER,
 salon_name TEXT NOT NULL DEFAULT '',
 transcript TEXT NOT NULL DEFAULT '',
 analysis TEXT NOT NULL DEFAULT '{}',
 created_at INTEGER NOT NULL,
 finished_at INTEGER,
 error_code TEXT,
 credits_consumed REAL,
 UNIQUE(marketer_id, telegram_file_unique_id)
);
CREATE INDEX IF NOT EXISTS sales_call_reports_rep_date ON sales_call_reports(marketer_id,created_at DESC);
CREATE INDEX IF NOT EXISTS sales_call_reports_status ON sales_call_reports(status,created_at DESC);
