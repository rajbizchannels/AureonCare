-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 135.
-- Appointment reminders by push; autopay with a saved card.
DO $$ BEGIN
  IF to_regclass('reminder_deliveries') IS NOT NULL THEN
    ALTER TABLE reminder_deliveries DROP CONSTRAINT IF EXISTS reminder_deliveries_channel_check;
    ALTER TABLE reminder_deliveries ADD CONSTRAINT reminder_deliveries_channel_check CHECK (channel IN ('in_app', 'email', 'whatsapp', 'push'));
  END IF;
END $$;
ALTER TABLE IF EXISTS patients ADD COLUMN IF NOT EXISTS autopay_payment_method_id varchar(255);
ALTER TABLE IF EXISTS patients ADD COLUMN IF NOT EXISTS autopay_consented_at timestamptz;
ALTER TABLE IF EXISTS patients ADD COLUMN IF NOT EXISTS autopay_consent_text text;
ALTER TABLE IF EXISTS billing_invoices ADD COLUMN IF NOT EXISTS autopay_attempted_at timestamptz;
ALTER TABLE IF EXISTS billing_invoices ADD COLUMN IF NOT EXISTS autopay_status varchar(20);
ALTER TABLE IF EXISTS billing_invoices ADD COLUMN IF NOT EXISTS autopay_error text;
