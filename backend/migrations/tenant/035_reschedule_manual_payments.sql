-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 131.
-- Patient rescheduling (appointments keep where they were moved from, when and by whom) and manual
-- payments against invoices (cash, cheque, bank transfer: who recorded them, and voiding).
ALTER TABLE IF EXISTS appointments ADD COLUMN IF NOT EXISTS previous_start_time timestamp without time zone;
ALTER TABLE IF EXISTS appointments ADD COLUMN IF NOT EXISTS rescheduled_at timestamptz;
ALTER TABLE IF EXISTS appointments ADD COLUMN IF NOT EXISTS rescheduled_by uuid;
ALTER TABLE IF EXISTS appointments ADD COLUMN IF NOT EXISTS reschedule_count integer NOT NULL DEFAULT 0;
ALTER TABLE IF EXISTS billing_payments ADD COLUMN IF NOT EXISTS recorded_by uuid;
ALTER TABLE IF EXISTS billing_payments ADD COLUMN IF NOT EXISTS voided_at timestamptz;
ALTER TABLE IF EXISTS billing_payments ADD COLUMN IF NOT EXISTS voided_by uuid;
ALTER TABLE IF EXISTS billing_payments ADD COLUMN IF NOT EXISTS void_reason text;
DO $cc$
DECLARE def text;
BEGIN
  IF to_regclass('billing_payments') IS NULL THEN RETURN; END IF;
  SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
   WHERE conrelid = to_regclass('billing_payments') AND conname = 'billing_payments_payment_method_check';
  IF def IS NOT NULL AND position('bank_transfer' in def) = 0 THEN
    ALTER TABLE billing_payments DROP CONSTRAINT billing_payments_payment_method_check;
    IF position('ARRAY[' in def) > 0 THEN
      EXECUTE 'ALTER TABLE billing_payments ADD CONSTRAINT billing_payments_payment_method_check '
        || replace(def, 'ARRAY[', 'ARRAY[''bank_transfer''::character varying, ');
    END IF;
  END IF;
  SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
   WHERE conrelid = to_regclass('billing_payments') AND conname = 'billing_payments_status_check';
  IF def IS NOT NULL AND position('voided' in def) = 0 THEN
    ALTER TABLE billing_payments DROP CONSTRAINT billing_payments_status_check;
    IF position('ARRAY[' in def) > 0 THEN
      EXECUTE 'ALTER TABLE billing_payments ADD CONSTRAINT billing_payments_status_check '
        || replace(def, 'ARRAY[', 'ARRAY[''voided''::character varying, ');
    END IF;
  END IF;
END $cc$;
