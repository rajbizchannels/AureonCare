-- Migration 140: Homeopathy specialty and its remedy library.
--
-- public.specialties gains 'homeopathy' (NUCC taxonomy 175L00000X, Homeopath). The remedy library
-- and the chart's Remedies tab are only for practices with this specialty. Then run the specialty
-- pack load (npm run packs:load, or paste the output of npm run packs:sql) to add its pack.
--
-- Per practice schema (template + every tenant):
--   practice_remedies           remedies a practice adds to the built-in library
--   homeopathic_prescriptions   remedies given to a patient: potency, dose, response at follow-up
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.
-- Tenant-runner twin: tenant/042_homeopathy.sql.

SET search_path TO public;

INSERT INTO public.specialties (code, name, taxonomy_code, is_active, sort_order)
VALUES ('homeopathy', 'Homeopathy', '175L00000X', true, 0)
ON CONFLICT (code) DO NOTHING;

INSERT INTO control.tenant_tables (table_name, sort_order) VALUES ('practice_remedies', 710), ('homeopathic_prescriptions', 711)
ON CONFLICT (table_name) DO NOTHING;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.patients', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format('SET search_path TO %I, public', s);
    EXECUTE $ddl$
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
$ddl$;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I.practice_remedies, %I.homeopathic_prescriptions TO aureoncare_app', s, s);
    END IF;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (42, %L) ON CONFLICT (version) DO NOTHING', s, '042_homeopathy.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '140 homeopathy: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('140_homeopathy.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
