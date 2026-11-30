-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants): it runs inside each
-- practice schema with unqualified names. For production, paste the matching global migration instead.
-- Gum charting, recall lists, herbal prescriptions, decimal outcome scores (global migration 117).

DO $$
BEGIN
  IF to_regclass('patients') IS NULL OR to_regclass('outcome_scores') IS NULL OR to_regclass('gift_vouchers') IS NULL THEN
    RAISE NOTICE '026_gum_recalls_herbal_measures: schema % lacks prerequisite tables, skipped', current_schema();
    RETURN;
  END IF;
  EXECUTE $ddl$
-- 1. Outcome measures: decimal scores (PSFS is a mean) and longer band names.
ALTER TABLE outcome_scores ALTER COLUMN total TYPE numeric(6,1);
ALTER TABLE outcome_scores ALTER COLUMN severity TYPE varchar(60);
-- 2. Gum (periodontal) charting: one row per examination; per tooth six sites
--    (distobuccal, buccal, mesiobuccal, distolingual, lingual, mesiolingual):
--    teeth = { "16": { "pd": [6], "rec": [6], "bop": [6], "plaque": [6], "supp": [6], "mobility": 0-3, "furcation": 0-3, "missing": bool } }
CREATE TABLE IF NOT EXISTS perio_exams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  exam_date date NOT NULL DEFAULT CURRENT_DATE,
  provider_id uuid,
  teeth jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_perio_exams_patient ON perio_exams (patient_id, exam_date DESC) WHERE voided_at IS NULL;
-- 3. Recall lists: a rule per service / appointment type ("scale and polish every 6 months"),
--    and one open recall per patient and rule.
CREATE TABLE IF NOT EXISTS recall_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(120) NOT NULL,
  appointment_type varchar(120),
  offering_id uuid,
  interval_months smallint NOT NULL DEFAULT 6 CHECK (interval_months BETWEEN 0 AND 120),
  interval_days smallint NOT NULL DEFAULT 0 CHECK (interval_days BETWEEN 0 AND 365),
  remind_days_before smallint NOT NULL DEFAULT 14 CHECK (remind_days_before BETWEEN 0 AND 120),
  notify_patient boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (appointment_type IS NOT NULL OR offering_id IS NOT NULL),
  CHECK (interval_months > 0 OR interval_days > 0)
);
CREATE TABLE IF NOT EXISTS patient_recalls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  rule_id uuid REFERENCES recall_rules(id) ON DELETE SET NULL,
  label varchar(120) NOT NULL,
  due_date date NOT NULL,
  status varchar(10) NOT NULL DEFAULT 'due' CHECK (status IN ('due', 'booked', 'done', 'dismissed')),
  source_appointment_id uuid,
  booked_appointment_id uuid,
  contact_count smallint NOT NULL DEFAULT 0,
  last_contacted_at timestamptz,
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS patient_recalls_one_open ON patient_recalls (patient_id, rule_id) WHERE status IN ('due', 'booked') AND rule_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_patient_recalls_due ON patient_recalls (due_date) WHERE status = 'due';
-- 4. Herbal prescriptions sent to an outside herbal pharmacy.
CREATE TABLE IF NOT EXISTS herbal_prescriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  prescriber_id uuid,
  formula_name varchar(160),
  herbs jsonb NOT NULL DEFAULT '[]'::jsonb,
  days smallint NOT NULL DEFAULT 7 CHECK (days BETWEEN 1 AND 180),
  preparation varchar(20) NOT NULL DEFAULT 'granules' CHECK (preparation IN ('raw_decoction', 'granules', 'powder', 'capsules', 'tablets', 'tincture', 'other')),
  dosage_instructions text,
  cautions text,
  pharmacy_name varchar(160),
  pharmacy_email varchar(255),
  status varchar(10) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'cancelled')),
  sent_at timestamptz,
  sent_to varchar(255),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_herbal_prescriptions_patient ON herbal_prescriptions (patient_id, created_at DESC);
-- 5. Gift vouchers bought online (Stripe Checkout on the practice's account).
ALTER TABLE gift_vouchers ADD COLUMN IF NOT EXISTS source varchar(10) NOT NULL DEFAULT 'desk';
ALTER TABLE gift_vouchers ADD COLUMN IF NOT EXISTS emailed_at timestamptz;
$ddl$;
END $$;
