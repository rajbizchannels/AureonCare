-- Migration 144: overnight eligibility checks.
--
-- Per practice schema (template + every tenant):
--   eligibility_batch_runs            one row per overnight (or "Run now") check of the next day's appointments
--   eligibility_checks.batch_run_id   which run a check belongs to
--   eligibility_checks.status         also 'incomplete' (details the payer needs are missing)
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.
-- Tenant-runner twin: tenant/046_eligibility_batches.sql.

SET search_path TO public;

-- New practices are cloned from `template` table by table: register the new table so they get it.
INSERT INTO control.tenant_tables (table_name, sort_order) VALUES ('eligibility_batch_runs', 714)
ON CONFLICT (table_name) DO NOTHING;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.patients', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.eligibility_batch_runs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), service_date date NOT NULL,
      trigger varchar(10) NOT NULL DEFAULT 'nightly' CHECK (trigger IN ('nightly', 'manual')),
      run_by uuid, started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
      totals jsonb NOT NULL DEFAULT '{}'::jsonb, error text)$q$, s);
    EXECUTE format('CREATE INDEX IF NOT EXISTS idx_eligibility_batch_runs_date ON %I.eligibility_batch_runs(service_date, started_at DESC)', s);
    IF to_regclass(format('%I.eligibility_checks', s)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I.eligibility_checks ADD COLUMN IF NOT EXISTS batch_run_id uuid', s);
      EXECUTE format('ALTER TABLE %I.eligibility_checks DROP CONSTRAINT IF EXISTS eligibility_checks_status_check', s);
      EXECUTE format($q$ALTER TABLE %I.eligibility_checks ADD CONSTRAINT eligibility_checks_status_check CHECK (status IN ('active', 'inactive', 'unknown', 'error', 'incomplete'))$q$, s);
      EXECUTE format('CREATE INDEX IF NOT EXISTS idx_eligibility_checks_appointment ON %I.eligibility_checks(appointment_id, checked_at DESC)', s);
    END IF;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (46, %L) ON CONFLICT (version) DO NOTHING', s, '046_eligibility_batches.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '144 eligibility batches: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('144_eligibility_batches.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
