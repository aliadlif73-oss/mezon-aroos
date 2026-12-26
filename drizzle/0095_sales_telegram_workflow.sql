-- One private, persisted Telegram wizard for each active salesperson; all customer data stays in D1.
CREATE TABLE IF NOT EXISTS sales_bot_workflows (
 marketer_id TEXT PRIMARY KEY,
 state_json TEXT NOT NULL,
 updated_at INTEGER NOT NULL,
 FOREIGN KEY(marketer_id) REFERENCES marketers(id)
);
