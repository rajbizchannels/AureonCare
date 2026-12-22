-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 136.
-- 42 CFR Part 2: protected patients, consents, disclosure log.
ALTER TABLE patients ADD COLUMN IF NOT EXISTS part2_protected boolean NOT NULL DEFAULT false;
ALTER TABLE patients ADD COLUMN IF NOT EXISTS part2_flagged_at timestamptz;
ALTER TABLE patients ADD COLUMN IF NOT EXISTS part2_flagged_by uuid;
CREATE TABLE IF NOT EXISTS part2_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  consent_type varchar(20) NOT NULL DEFAULT 'tpo' CHECK (consent_type IN ('tpo', 'specific')),
  recipient text NOT NULL,
  purpose text NOT NULL,
  information_scope text NOT NULL,
  expires_on date,
  expiry_event text,
  signed_by_name text NOT NULL,
  signed_at timestamptz NOT NULL DEFAULT now(),
  signature_method varchar(20) NOT NULL DEFAULT 'paper' CHECK (signature_method IN ('paper', 'electronic', 'portal')),
  recorded_by uuid,
  revoked_at timestamptz,
  revoked_by uuid,
  revocation_note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_part2_consents_patient ON part2_consents (patient_id, signed_at DESC);
CREATE TABLE IF NOT EXISTS part2_disclosures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  consent_id uuid REFERENCES part2_consents(id) ON DELETE SET NULL,
  basis varchar(30) NOT NULL CHECK (basis IN ('consent', 'medical_emergency', 'patient_request', 'other_permitted')),
  purpose varchar(30) NOT NULL,
  recipient text NOT NULL,
  description text NOT NULL,
  emergency_reason text,
  disclosed_by uuid,
  disclosed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_part2_disclosures_patient ON part2_disclosures (patient_id, disclosed_at DESC);
