-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants): it runs inside each
-- practice schema with unqualified names. For production, paste the matching global migration instead.
-- Clinical imaging, patient food diary, medication monitoring (global migration 119).

DO $$
BEGIN
  IF to_regclass('patients') IS NULL THEN
    RAISE NOTICE '027_imaging_food_diary_monitoring: schema % lacks prerequisite tables, skipped', current_schema();
    RETURN;
  END IF;
  EXECUTE $ddl$
-- 1. Clinical images (X-rays, intra-oral images, scans, clinical photos): a viewing copy (JPEG/PNG) encrypted
--    at rest with the message key, metadata stripped. DICOM files are decoded in the browser; the original
--    stays in the practice's imaging system. Linked to a tooth (FDI) or a body region. Never in the portal.
CREATE TABLE IF NOT EXISTS clinical_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  taken_on date NOT NULL DEFAULT CURRENT_DATE,
  modality varchar(20) NOT NULL DEFAULT 'xray',
  title varchar(200),
  body_site varchar(120),
  tooth varchar(40),
  region_code varchar(60),
  report text,
  reported_by uuid,
  reported_at timestamptz,
  source_format varchar(10) NOT NULL DEFAULT 'image',
  dicom_meta jsonb,
  pixel_spacing_mm numeric(8,5),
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
  updated_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_clinical_images_patient ON clinical_images (patient_id, taken_on DESC) WHERE voided_at IS NULL;
-- 2. Patient food diary: what the patient ate (from the portal) or what staff recorded, with a nutrient
--    snapshot per line and an optional encrypted meal photo; the clinician's comments on a period.
CREATE TABLE IF NOT EXISTS food_diary_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  entry_date date NOT NULL DEFAULT CURRENT_DATE,
  meal varchar(20) NOT NULL DEFAULT 'breakfast',
  entry_time time,
  food_source varchar(12) NOT NULL DEFAULT 'free',
  food_id uuid,
  name varchar(200) NOT NULL,
  quantity_g numeric(7,1),
  serving_note varchar(120),
  kcal numeric(7,1), protein_g numeric(6,1), carbs_g numeric(6,1), sugar_g numeric(6,1), fibre_g numeric(6,1),
  fat_g numeric(6,1), sat_fat_g numeric(6,1), sodium_mg numeric(8,1),
  notes text,
  hunger_before smallint CHECK (hunger_before BETWEEN 0 AND 10),
  photo_mime varchar(20),
  photo_size integer,
  photo_ciphertext text,
  photo_iv text,
  photo_tag text,
  logged_by varchar(10) NOT NULL DEFAULT 'patient',
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_food_diary_patient ON food_diary_entries (patient_id, entry_date DESC) WHERE voided_at IS NULL;
CREATE TABLE IF NOT EXISTS food_diary_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  period_start date NOT NULL,
  period_end date NOT NULL,
  comment text NOT NULL,
  share_with_patient boolean NOT NULL DEFAULT true,
  reviewed_by uuid,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start)
);
CREATE INDEX IF NOT EXISTS idx_food_diary_reviews_patient ON food_diary_reviews (patient_id, period_end DESC);
-- 3. Medication monitoring (clozapine, lithium, valproate, carbamazepine, antipsychotic metabolic checks):
--    a plan per patient and medicine, and the results entered against it. Due dates and alerts are worked
--    out from the protocol (services/medMonitoringProtocols.js) and these rows.
CREATE TABLE IF NOT EXISTS med_monitoring_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  protocol varchar(40) NOT NULL,
  medication_name varchar(200),
  prescription_id uuid,
  started_on date NOT NULL DEFAULT CURRENT_DATE,
  status varchar(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'stopped')),
  thresholds jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes text,
  reminders jsonb NOT NULL DEFAULT '{}'::jsonb,
  provider_id uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  stopped_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS med_monitoring_one_active ON med_monitoring_plans (patient_id, protocol) WHERE status <> 'stopped';
CREATE TABLE IF NOT EXISTS med_monitoring_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES med_monitoring_plans(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  test_code varchar(40) NOT NULL,
  value numeric(12,3),
  value_text varchar(200),
  unit varchar(20),
  taken_on date NOT NULL DEFAULT CURRENT_DATE,
  flag varchar(10) NOT NULL DEFAULT 'normal',
  flag_reason varchar(200),
  note text,
  lab_order_id uuid,
  acknowledged_by uuid,
  acknowledged_at timestamptz,
  entered_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_med_monitoring_results_plan ON med_monitoring_results (plan_id, test_code, taken_on DESC) WHERE voided_at IS NULL;
-- 4. Foods copied from USDA FoodData Central into the practice's own list keep their FDC id (one copy each).
ALTER TABLE IF EXISTS practice_foods ADD COLUMN IF NOT EXISTS fdc_id integer;
ALTER TABLE IF EXISTS practice_foods ADD COLUMN IF NOT EXISTS source varchar(30);
DO $pf$ BEGIN
  IF to_regclass('practice_foods') IS NOT NULL THEN
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS practice_foods_fdc_id ON practice_foods (fdc_id) WHERE fdc_id IS NOT NULL';
  END IF;
END $pf$;
$ddl$;
END $$;
