-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants): it runs inside each
-- practice schema with unqualified names. For production, paste the matching global migration instead.
-- Clinical features: recurring appointments, dental charting, psychotherapy notes, outcome scores,
-- body-region charting, vitals. Global migration 112 does the same everywhere (and adds CDT codes
-- and the new specialties).

DO $$
BEGIN
  IF to_regclass('patients') IS NULL OR to_regclass('recurring_appointments') IS NULL OR to_regclass('form_submissions') IS NULL THEN
    RAISE NOTICE '022_clinical_features: schema % lacks prerequisite tables, skipped', current_schema();
    RETURN;
  END IF;
  EXECUTE $ddl$
-- 1. Recurring appointments: the (so far unused) recurring_appointments table becomes the series.
ALTER TABLE recurring_appointments ADD COLUMN IF NOT EXISTS frequency varchar(10) NOT NULL DEFAULT 'weekly';
ALTER TABLE recurring_appointments ADD COLUMN IF NOT EXISTS interval_count integer NOT NULL DEFAULT 1;
ALTER TABLE recurring_appointments ADD COLUMN IF NOT EXISTS weekdays integer[];
ALTER TABLE recurring_appointments ADD COLUMN IF NOT EXISTS occurrences integer;
ALTER TABLE recurring_appointments ADD COLUMN IF NOT EXISTS until_date date;
ALTER TABLE recurring_appointments ADD COLUMN IF NOT EXISTS appointment_type varchar(100);
ALTER TABLE recurring_appointments ADD COLUMN IF NOT EXISTS offering_id uuid;
ALTER TABLE recurring_appointments ADD COLUMN IF NOT EXISTS location_id uuid;
ALTER TABLE recurring_appointments ADD COLUMN IF NOT EXISTS reason text;
ALTER TABLE recurring_appointments ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE recurring_appointments ADD COLUMN IF NOT EXISTS created_by uuid;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS series_index integer;
CREATE INDEX IF NOT EXISTS idx_appointments_series ON appointments (recurring_appointment_id, series_index) WHERE recurring_appointment_id IS NOT NULL;

-- 2. Dental charting (FDI tooth numbers; CDT codes from public.medical_codes, code_type 'CDT').
CREATE TABLE IF NOT EXISTS dental_chart_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  tooth varchar(3) NOT NULL,
  surfaces text[] NOT NULL DEFAULT '{}',
  entry_type varchar(12) NOT NULL CHECK (entry_type IN ('condition', 'existing', 'planned', 'completed')),
  condition varchar(40),
  cdt_code varchar(10),
  description text,
  fee numeric(12,2),
  provider_id uuid,
  appointment_id uuid,
  performed_on date,
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  voided_by uuid
);
CREATE INDEX IF NOT EXISTS idx_dental_chart_patient ON dental_chart_entries (patient_id, tooth) WHERE voided_at IS NULL;

-- 3. Psychotherapy notes: kept apart from the chart (never in medical_records, never in the portal,
--    exports or the AI summary), encrypted, readable by their author only.
CREATE TABLE IF NOT EXISTS psychotherapy_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  author_id uuid NOT NULL,
  appointment_id uuid,
  session_date date NOT NULL DEFAULT CURRENT_DATE,
  body_ciphertext text NOT NULL,
  body_iv varchar(32) NOT NULL,
  body_tag varchar(32) NOT NULL,
  key_version smallint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_psychotherapy_notes_author ON psychotherapy_notes (author_id, patient_id, session_date DESC) WHERE deleted_at IS NULL;

-- 5. Outcome measures (PHQ-9, GAD-7), scored from form submissions.
CREATE TABLE IF NOT EXISTS outcome_scores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  submission_id uuid NOT NULL UNIQUE REFERENCES form_submissions(id) ON DELETE CASCADE,
  measure varchar(20) NOT NULL,
  total integer,
  severity varchar(30),
  item_scores integer[] NOT NULL DEFAULT '{}',
  answered integer NOT NULL DEFAULT 0,
  complete boolean NOT NULL DEFAULT false,
  risk_flag boolean NOT NULL DEFAULT false,
  administered_at timestamptz,
  scored_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_outcome_scores_patient ON outcome_scores (patient_id, measure, administered_at);

-- 7. Body-region charting (dermatology, chiropractic, physiotherapy ...).
CREATE TABLE IF NOT EXISTS body_chart_findings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  body_view varchar(5) NOT NULL CHECK (body_view IN ('front', 'back')),
  region varchar(40) NOT NULL,
  x numeric(5,2),
  y numeric(5,2),
  finding_type varchar(20) NOT NULL,
  label varchar(160),
  size_mm numeric(7,1),
  severity smallint CHECK (severity BETWEEN 0 AND 10),
  status varchar(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'resolved')),
  observed_on date NOT NULL DEFAULT CURRENT_DATE,
  resolved_on date,
  notes text,
  provider_id uuid,
  appointment_id uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_body_chart_patient ON body_chart_findings (patient_id, region) WHERE voided_at IS NULL;

-- 8. Vitals and body measures (metric units; the app converts for display).
CREATE TABLE IF NOT EXISTS vitals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  measured_at timestamptz NOT NULL DEFAULT now(),
  systolic smallint CHECK (systolic BETWEEN 40 AND 300),
  diastolic smallint CHECK (diastolic BETWEEN 20 AND 200),
  heart_rate smallint CHECK (heart_rate BETWEEN 20 AND 300),
  respiratory_rate smallint CHECK (respiratory_rate BETWEEN 4 AND 80),
  temperature_c numeric(4,1) CHECK (temperature_c BETWEEN 30 AND 45),
  spo2 smallint CHECK (spo2 BETWEEN 50 AND 100),
  weight_kg numeric(6,2) CHECK (weight_kg BETWEEN 0.3 AND 500),
  height_cm numeric(5,1) CHECK (height_cm BETWEEN 20 AND 260),
  waist_cm numeric(5,1) CHECK (waist_cm BETWEEN 20 AND 300),
  hip_cm numeric(5,1) CHECK (hip_cm BETWEEN 20 AND 300),
  body_fat_pct numeric(4,1) CHECK (body_fat_pct BETWEEN 1 AND 75),
  blood_glucose_mmol numeric(5,2) CHECK (blood_glucose_mmol BETWEEN 0.5 AND 60),
  pain_score smallint CHECK (pain_score BETWEEN 0 AND 10),
  notes text,
  appointment_id uuid,
  recorded_by uuid,
  source varchar(20) NOT NULL DEFAULT 'clinic',
  created_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_vitals_patient ON vitals (patient_id, measured_at) WHERE voided_at IS NULL;
$ddl$;
END $$;
