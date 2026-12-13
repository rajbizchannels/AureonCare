-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 142.
-- Homeopathic repertory: practice rubrics and saved repertorisations.
CREATE TABLE IF NOT EXISTS practice_rubrics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chapter varchar(60) NOT NULL,
  rubric text NOT NULL,
  remedies jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE TABLE IF NOT EXISTS repertorisations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  rubrics jsonb NOT NULL,
  results jsonb NOT NULL,
  method varchar(20) NOT NULL DEFAULT 'totality',
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_repertorisations_patient ON repertorisations (patient_id, created_at DESC);
