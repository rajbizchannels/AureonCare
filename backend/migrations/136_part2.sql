-- Migration 136: 42 CFR Part 2 — substance use disorder (SUD) records.
--
-- Per practice schema (template + every tenant):
--   patients.part2_protected / part2_flagged_at / part2_flagged_by
--       the patient's records come from a Part 2 program and may leave the practice only with
--       Part 2 consent (or in a medical emergency, 42 CFR 2.51), with the redisclosure notice
--   part2_consents     written consents (42 CFR 2.31): a single consent for treatment, payment and
--                      health care operations (TPO), or one for a named recipient and purpose; revocable
--   part2_disclosures  every disclosure of a protected patient's records: the patient's accounting (2.24)
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.
-- Tenant-runner twin: tenant/039_part2.sql.

SET search_path TO public;

INSERT INTO control.tenant_tables (table_name, sort_order) VALUES ('part2_consents', 700), ('part2_disclosures', 701)
ON CONFLICT (table_name) DO NOTHING;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.patients', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format('SET search_path TO %I, public', s);
    EXECUTE $ddl$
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
$ddl$;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I.part2_consents, %I.part2_disclosures TO aureoncare_app', s, s);
    END IF;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (39, %L) ON CONFLICT (version) DO NOTHING', s, '039_part2.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '136 Part 2: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('136_part2.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
