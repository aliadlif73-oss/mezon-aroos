ALTER TABLE sales_phone_leads ADD COLUMN linked_salon_id TEXT;
ALTER TABLE sales_phone_leads ADD COLUMN sales_stage TEXT NOT NULL DEFAULT 'new';
CREATE INDEX IF NOT EXISTS idx_sales_leads_linked_salon ON sales_phone_leads(linked_salon_id);
