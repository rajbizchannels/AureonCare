-- Migration 142: homeopathic repertory (Homeopathy specialty).
--
-- Per practice schema (template + every tenant):
--   practice_rubrics     rubrics a practice adds to the built-in starter repertory
--   repertorisations     a patient's repertorisation: chosen rubrics, ranked remedies, notes
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.
-- Tenant-runner twin: tenant/044_repertory.sql.

SET search_path TO public;

INSERT INTO control.tenant_tables (table_name, sort_order) VALUES ('practice_rubrics', 712), ('repertorisations', 713)
ON CONFLICT (table_name) DO NOTHING;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.patients', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format('SET search_path TO %I, public', s);
    EXECUTE $ddl$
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
$ddl$;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I.practice_rubrics, %I.repertorisations TO aureoncare_app', s, s);
    END IF;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (44, %L) ON CONFLICT (version) DO NOTHING', s, '044_repertory.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '142 repertory: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('142_repertory.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
