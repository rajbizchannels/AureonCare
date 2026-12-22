-- Migration 112: clinical features — recurring appointments, dental charting and CDT codes,
-- psychotherapy notes kept apart from the chart, scored outcome measures (PHQ-9, GAD-7),
-- body-region charting, and vitals / body measures with trends.
--
-- Creates the tables in every practice schema and the template, registers them for new practices,
-- adds CDT codes to the shared code catalogue and the chiropractic / complementary-medicine
-- specialties. The specialty PACKS themselves are files: load them with `npm run packs:load`.
--
-- CDT codes: the code numbers carry AureonCare's own short labels. The ADA's official descriptors are
-- copyrighted and not shipped; with a CDT licence the operator can load them into public.medical_codes (code_type CDT).
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run. The tenant runner's
-- equivalent is tenant/022_clinical_features.sql.

SET search_path TO public;

INSERT INTO control.tenant_tables (table_name, sort_order) VALUES
  ('dental_chart_entries', 600), ('psychotherapy_notes', 601), ('outcome_scores', 602),
  ('body_chart_findings', 603), ('vitals', 604)
ON CONFLICT (table_name) DO NOTHING;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.patients', s)) IS NULL OR to_regclass(format('%I.recurring_appointments', s)) IS NULL
       OR to_regclass(format('%I.form_submissions', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format('SET search_path TO %I, public', s);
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
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I.dental_chart_entries, %I.psychotherapy_notes, %I.outcome_scores, %I.body_chart_findings, %I.vitals TO aureoncare_app', s, s, s, s, s);
    END IF;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (22, %L) ON CONFLICT (version) DO NOTHING', s, '022_clinical_features.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '112 clinical features: applied in % schema(s); % skipped', done, skipped;
END $fan$;

-- CDT codes (dental procedures), alongside ICD-10 and CPT.
INSERT INTO public.medical_codes (code, description, code_type, category, is_active) VALUES
  ('D0120', 'Periodic oral evaluation', 'CDT', 'Diagnostic', true),
  ('D0140', 'Limited oral evaluation, problem focused', 'CDT', 'Diagnostic', true),
  ('D0150', 'Comprehensive oral evaluation', 'CDT', 'Diagnostic', true),
  ('D0180', 'Comprehensive periodontal evaluation', 'CDT', 'Diagnostic', true),
  ('D0210', 'Full-mouth radiographs', 'CDT', 'Diagnostic', true),
  ('D0220', 'Periapical radiograph, first image', 'CDT', 'Diagnostic', true),
  ('D0230', 'Periapical radiograph, each additional image', 'CDT', 'Diagnostic', true),
  ('D0272', 'Bitewings, two images', 'CDT', 'Diagnostic', true),
  ('D0274', 'Bitewings, four images', 'CDT', 'Diagnostic', true),
  ('D0330', 'Panoramic radiograph', 'CDT', 'Diagnostic', true),
  ('D1110', 'Prophylaxis, adult', 'CDT', 'Preventive', true),
  ('D1120', 'Prophylaxis, child', 'CDT', 'Preventive', true),
  ('D1206', 'Fluoride varnish', 'CDT', 'Preventive', true),
  ('D1208', 'Topical fluoride', 'CDT', 'Preventive', true),
  ('D1351', 'Sealant, per tooth', 'CDT', 'Preventive', true),
  ('D2140', 'Amalgam filling, one surface', 'CDT', 'Restorative', true),
  ('D2150', 'Amalgam filling, two surfaces', 'CDT', 'Restorative', true),
  ('D2160', 'Amalgam filling, three surfaces', 'CDT', 'Restorative', true),
  ('D2330', 'Resin composite, one surface, anterior', 'CDT', 'Restorative', true),
  ('D2331', 'Resin composite, two surfaces, anterior', 'CDT', 'Restorative', true),
  ('D2391', 'Resin composite, one surface, posterior', 'CDT', 'Restorative', true),
  ('D2392', 'Resin composite, two surfaces, posterior', 'CDT', 'Restorative', true),
  ('D2393', 'Resin composite, three surfaces, posterior', 'CDT', 'Restorative', true),
  ('D2740', 'Crown, porcelain/ceramic', 'CDT', 'Restorative', true),
  ('D2750', 'Crown, porcelain fused to high noble metal', 'CDT', 'Restorative', true),
  ('D2950', 'Core build-up', 'CDT', 'Restorative', true),
  ('D2962', 'Labial veneer, porcelain laminate', 'CDT', 'Restorative', true),
  ('D3220', 'Pulpotomy', 'CDT', 'Endodontics', true),
  ('D3310', 'Root canal, anterior tooth', 'CDT', 'Endodontics', true),
  ('D3320', 'Root canal, premolar', 'CDT', 'Endodontics', true),
  ('D3330', 'Root canal, molar', 'CDT', 'Endodontics', true),
  ('D4341', 'Scaling and root planing, four or more teeth per quadrant', 'CDT', 'Periodontics', true),
  ('D4342', 'Scaling and root planing, one to three teeth per quadrant', 'CDT', 'Periodontics', true),
  ('D4910', 'Periodontal maintenance', 'CDT', 'Periodontics', true),
  ('D5110', 'Complete denture, upper', 'CDT', 'Prosthodontics', true),
  ('D5120', 'Complete denture, lower', 'CDT', 'Prosthodontics', true),
  ('D6010', 'Implant body, endosteal', 'CDT', 'Implant services', true),
  ('D6058', 'Implant crown, abutment-supported porcelain/ceramic', 'CDT', 'Implant services', true),
  ('D6240', 'Bridge pontic, porcelain fused to high noble metal', 'CDT', 'Prosthodontics', true),
  ('D7140', 'Extraction, erupted tooth or exposed root', 'CDT', 'Oral surgery', true),
  ('D7210', 'Surgical extraction, erupted tooth', 'CDT', 'Oral surgery', true),
  ('D7240', 'Removal of impacted tooth, completely bony', 'CDT', 'Oral surgery', true),
  ('D8080', 'Comprehensive orthodontic treatment, adolescent', 'CDT', 'Orthodontics', true),
  ('D9110', 'Palliative treatment of dental pain', 'CDT', 'Adjunctive', true),
  ('D9230', 'Nitrous oxide analgesia', 'CDT', 'Adjunctive', true),
  ('D9944', 'Occlusal guard, hard appliance, full arch', 'CDT', 'Adjunctive', true)
ON CONFLICT (code) DO NOTHING;

-- Specialties for the new packs (chiropractic.v1, complementary_medicine.v1).
INSERT INTO public.specialties (code, name) VALUES
  ('chiropractic', 'Chiropractic'),
  ('complementary_medicine', 'Complementary & Integrative Medicine')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('112_clinical_features.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
