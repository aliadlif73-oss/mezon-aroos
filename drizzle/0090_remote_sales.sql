-- Non-presential sales: server-enforced trial, owner-approved bank transfers, and onboarding.
CREATE TABLE IF NOT EXISTS sales_payment_requests (
 id TEXT PRIMARY KEY,
 salon_id TEXT NOT NULL,
 marketer_id TEXT NOT NULL,
 plan_id TEXT NOT NULL,
 plan_name TEXT NOT NULL,
 months INTEGER NOT NULL,
 expected_amount INTEGER NOT NULL,
 reported_amount INTEGER NOT NULL,
 payment_ref TEXT NOT NULL,
 note TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','approved','rejected','error')),
 requested_at INTEGER NOT NULL,
 handled_at INTEGER,
 handled_by TEXT,
 FOREIGN KEY(salon_id) REFERENCES salons(id),
 FOREIGN KEY(marketer_id) REFERENCES marketers(id)
);
CREATE INDEX IF NOT EXISTS idx_sales_payment_salon ON sales_payment_requests(salon_id,requested_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_payment_one_pending ON sales_payment_requests(salon_id) WHERE status IN ('pending','processing');
CREATE TABLE IF NOT EXISTS sales_remote_setup (
 salon_id TEXT PRIMARY KEY,
 device_ready INTEGER NOT NULL DEFAULT 0,
 manager_trained INTEGER NOT NULL DEFAULT 0,
 test_passed INTEGER NOT NULL DEFAULT 0,
 handed_over INTEGER NOT NULL DEFAULT 0,
 device_type TEXT NOT NULL DEFAULT '',
 updated_at INTEGER NOT NULL,
 FOREIGN KEY(salon_id) REFERENCES salons(id)
);
