-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants): it runs inside each
-- practice schema with unqualified names. For production, paste the matching global migration instead.
-- Deposits, no-show / late-cancellation fees and gift vouchers (global migration 116 does the same everywhere).

DO $$
BEGIN
  IF to_regclass('patients') IS NULL OR to_regclass('appointment_types') IS NULL OR to_regclass('billing_payments') IS NULL THEN
    RAISE NOTICE '025_deposits_vouchers_fees: schema % lacks prerequisite tables, skipped', current_schema();
    RETURN;
  END IF;
  EXECUTE $ddl$
-- 1. Deposits and no-show / late-cancellation fees, per appointment type.
ALTER TABLE appointment_types ADD COLUMN IF NOT EXISTS deposit_amount numeric(10,2) CHECK (deposit_amount IS NULL OR deposit_amount >= 0);
ALTER TABLE appointment_types ADD COLUMN IF NOT EXISTS deposit_scope varchar(10) NOT NULL DEFAULT 'online' CHECK (deposit_scope IN ('online', 'all'));
ALTER TABLE appointment_types ADD COLUMN IF NOT EXISTS no_show_fee numeric(10,2) CHECK (no_show_fee IS NULL OR no_show_fee >= 0);
ALTER TABLE appointment_types ADD COLUMN IF NOT EXISTS late_cancel_fee numeric(10,2) CHECK (late_cancel_fee IS NULL OR late_cancel_fee >= 0);
ALTER TABLE appointment_types ADD COLUMN IF NOT EXISTS late_cancel_hours integer NOT NULL DEFAULT 24 CHECK (late_cancel_hours BETWEEN 0 AND 336);
-- requested → paid → applied (to the visit's invoice) | forfeited (kept as a fee) | refund_due (cancelled in time)
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS deposit_status varchar(12);
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS deposit_amount numeric(10,2);
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS deposit_invoice_id uuid;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS deposit_applied_invoice_id uuid;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS fee_kind varchar(12);
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS fee_amount numeric(10,2);
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS fee_invoice_id uuid;
CREATE INDEX IF NOT EXISTS idx_appointments_deposit_open ON appointments (patient_id) WHERE deposit_status = 'paid';
-- 2. Gift vouchers. A voucher is sold on an invoice and becomes usable once that invoice is paid;
--    redeeming it records a payment (method gift_voucher) on another invoice.
CREATE TABLE IF NOT EXISTS gift_vouchers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code varchar(20) NOT NULL UNIQUE,
  initial_amount numeric(10,2) NOT NULL CHECK (initial_amount > 0),
  balance numeric(10,2) NOT NULL CHECK (balance >= 0),
  status varchar(16) NOT NULL DEFAULT 'pending_payment' CHECK (status IN ('pending_payment', 'active', 'redeemed', 'expired', 'void')),
  purchaser_patient_id uuid REFERENCES patients(id) ON DELETE SET NULL,
  purchaser_name varchar(160),
  purchaser_email varchar(255),
  recipient_name varchar(160),
  recipient_email varchar(255),
  message text,
  expires_on date,
  sale_invoice_id uuid,
  created_by uuid,
  voided_at timestamptz,
  void_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS gift_voucher_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  voucher_id uuid NOT NULL REFERENCES gift_vouchers(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL,
  payment_id uuid,
  amount numeric(10,2) NOT NULL CHECK (amount > 0),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  reversed_at timestamptz,
  reversed_by uuid
);
CREATE INDEX IF NOT EXISTS idx_gift_voucher_redemptions_voucher ON gift_voucher_redemptions (voucher_id);
ALTER TABLE billing_payments DROP CONSTRAINT IF EXISTS billing_payments_payment_method_check;
ALTER TABLE billing_payments ADD CONSTRAINT billing_payments_payment_method_check
  CHECK (payment_method IN ('cash', 'credit_card', 'debit_card', 'check', 'ach', 'wire', 'insurance', 'other', 'gift_voucher'));
$ddl$;
END $$;
