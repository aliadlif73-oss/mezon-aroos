CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_payment_unique_live_reference ON sales_payment_requests(payment_ref) WHERE status IN ('pending','processing','approved');
