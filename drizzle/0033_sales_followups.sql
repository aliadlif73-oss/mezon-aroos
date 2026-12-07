-- Phone sales follow-up lifecycle; no AI request or automatic customer calling.
ALTER TABLE sales_phone_leads ADD COLUMN next_followup_at INTEGER;
ALTER TABLE sales_phone_leads ADD COLUMN followup_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE sales_phone_leads ADD COLUMN followup_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sales_phone_leads ADD COLUMN reminder_sent_at INTEGER;
ALTER TABLE sales_phone_leads ADD COLUMN attempted_at INTEGER;
ALTER TABLE sales_call_bot_links ADD COLUMN awaiting_action TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS sales_phone_due_queue ON sales_phone_leads(assigned_marketer_id,status,next_followup_at,created_at);
CREATE TABLE IF NOT EXISTS sales_phone_history (
 id TEXT PRIMARY KEY,
 lead_id TEXT NOT NULL REFERENCES sales_phone_leads(id),
 marketer_id TEXT NOT NULL REFERENCES marketers(id),
 event TEXT NOT NULL,
 description TEXT NOT NULL DEFAULT '',
 due_at INTEGER,
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sales_phone_history_lookup ON sales_phone_history(lead_id,created_at DESC);
