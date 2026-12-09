-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 134.
-- The patient's Customer on the practice's Stripe account, for saved cards. Cards stay at Stripe.
ALTER TABLE IF EXISTS patients ADD COLUMN IF NOT EXISTS stripe_customer_id varchar(255);
CREATE UNIQUE INDEX IF NOT EXISTS idx_patients_stripe_customer ON patients (stripe_customer_id) WHERE stripe_customer_id IS NOT NULL;
