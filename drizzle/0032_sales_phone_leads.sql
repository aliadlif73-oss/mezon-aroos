-- CRM phone queue independent of salons already registered in the virtual fitting platform.
CREATE TABLE IF NOT EXISTS sales_phone_leads (
 id TEXT PRIMARY KEY,
 phone TEXT NOT NULL UNIQUE,
 salon_name TEXT NOT NULL,
 contact_name TEXT NOT NULL DEFAULT '',
 city TEXT NOT NULL DEFAULT '',
 note TEXT NOT NULL DEFAULT '',
 assigned_marketer_id TEXT NOT NULL REFERENCES marketers(id),
 status TEXT NOT NULL DEFAULT 'queued',
 short_report TEXT NOT NULL DEFAULT '',
 last_outcome TEXT NOT NULL DEFAULT '',
 created_at INTEGER NOT NULL,
 claimed_at INTEGER,
 completed_at INTEGER,
 updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sales_phone_leads_queue ON sales_phone_leads(assigned_marketer_id,status,created_at);
ALTER TABLE sales_call_reports ADD COLUMN phone_lead_id TEXT REFERENCES sales_phone_leads(id);
CREATE INDEX IF NOT EXISTS sales_call_reports_lead_id ON sales_call_reports(phone_lead_id);
ALTER TABLE sales_call_bot_links ADD COLUMN awaiting_lead_id TEXT;
