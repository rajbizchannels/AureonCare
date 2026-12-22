-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 140.
-- Homeopathic remedy library: practice-added remedies and remedies given to patients.
CREATE TABLE IF NOT EXISTS practice_remedies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  abbr varchar(30) NOT NULL,
  name text NOT NULL,
  common_name text,
  kingdom varchar(20) NOT NULL DEFAULT 'plant',
  keynotes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS practice_remedies_abbr_uq ON practice_remedies (lower(abbr)) WHERE archived_at IS NULL;
CREATE TABLE IF NOT EXISTS homeopathic_prescriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  remedy_abbr varchar(30) NOT NULL,
  remedy_name text NOT NULL,
  potency varchar(30) NOT NULL,
  dose text,
  frequency text,
  duration text,
  instructions text,
  given_on date NOT NULL DEFAULT CURRENT_DATE,
  response varchar(20) CHECK (response IN ('better', 'partly_better', 'no_change', 'aggravation', 'worse', 'new_symptoms')),
  response_notes text,
  response_on date,
  prescribed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  voided_by uuid,
  void_reason text
);
CREATE INDEX IF NOT EXISTS idx_homeo_rx_patient ON homeopathic_prescriptions (patient_id, given_on DESC);
