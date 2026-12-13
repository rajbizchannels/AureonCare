-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 137.
-- Claims: line charges, rendering provider, payer, prior authorisation, attachments, which payer is billed.
ALTER TABLE IF EXISTS claims ADD COLUMN IF NOT EXISTS line_items jsonb;
ALTER TABLE IF EXISTS claims ADD COLUMN IF NOT EXISTS rendering_provider_id uuid;
ALTER TABLE IF EXISTS claims ADD COLUMN IF NOT EXISTS insurance_payer_id uuid;
ALTER TABLE IF EXISTS claims ADD COLUMN IF NOT EXISTS prior_auth_number varchar(50);
ALTER TABLE IF EXISTS claims ADD COLUMN IF NOT EXISTS attachments jsonb;
ALTER TABLE IF EXISTS claims ADD COLUMN IF NOT EXISTS payer_responsibility char(1) NOT NULL DEFAULT 'P';
ALTER TABLE IF EXISTS claims ADD COLUMN IF NOT EXISTS primary_paid_amount numeric(12,2);
ALTER TABLE IF EXISTS claims ADD COLUMN IF NOT EXISTS primary_paid_date date;
ALTER TABLE IF EXISTS claims ADD COLUMN IF NOT EXISTS part2_protected boolean NOT NULL DEFAULT false;
-- Autopay: retries after a failed charge.
ALTER TABLE IF EXISTS billing_invoices ADD COLUMN IF NOT EXISTS autopay_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE IF EXISTS billing_invoices ADD COLUMN IF NOT EXISTS autopay_next_attempt_at timestamptz;
-- 42 CFR Part 2 on single entries.
ALTER TABLE IF EXISTS medical_records ADD COLUMN IF NOT EXISTS part2_protected boolean NOT NULL DEFAULT false;
ALTER TABLE IF EXISTS diagnosis ADD COLUMN IF NOT EXISTS part2_protected boolean NOT NULL DEFAULT false;
ALTER TABLE IF EXISTS prescriptions ADD COLUMN IF NOT EXISTS part2_protected boolean NOT NULL DEFAULT false;
ALTER TABLE IF EXISTS lab_orders ADD COLUMN IF NOT EXISTS part2_protected boolean NOT NULL DEFAULT false;
