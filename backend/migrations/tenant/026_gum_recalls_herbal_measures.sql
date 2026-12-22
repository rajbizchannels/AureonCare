-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants): it runs inside each
-- practice schema with unqualified names. For production, paste the matching global migration instead.
-- Gum charting, recall lists, decimal outcome scores (global migration 117).

DO $$
BEGIN
  IF to_regclass('patients') IS NULL OR to_regclass('outcome_scores') IS NULL OR to_regclass('gift_vouchers') IS NULL OR to_regclass('body_chart_findings') IS NULL THEN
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
-- 4. Clinical photos on body-chart findings: encrypted at rest (the message key), metadata stripped,
--    never shown in the patient portal. Compared side by side over time.
CREATE TABLE IF NOT EXISTS body_chart_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  finding_id uuid NOT NULL REFERENCES body_chart_findings(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  taken_on date NOT NULL DEFAULT CURRENT_DATE,
  caption varchar(200),
  mime_type varchar(20) NOT NULL,
  width integer,
  height integer,
  size_bytes integer NOT NULL,
  content_ciphertext text NOT NULL,
  content_iv text NOT NULL,
  content_tag text NOT NULL,
  key_version smallint NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_body_chart_photos_finding ON body_chart_photos (finding_id, taken_on) WHERE voided_at IS NULL;
-- 5. Gift vouchers bought online (Stripe Checkout on the practice's account).
ALTER TABLE gift_vouchers ADD COLUMN IF NOT EXISTS source varchar(10) NOT NULL DEFAULT 'desk';
ALTER TABLE gift_vouchers ADD COLUMN IF NOT EXISTS emailed_at timestamptz;
$ddl$;
END $$;
