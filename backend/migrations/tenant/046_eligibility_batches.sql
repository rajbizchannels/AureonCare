-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 144.
-- Overnight eligibility checks: one row per run; checks point at their run; 'incomplete' = details missing.
CREATE TABLE IF NOT EXISTS eligibility_batch_runs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_date date NOT NULL,
  trigger      varchar(10) NOT NULL DEFAULT 'nightly' CHECK (trigger IN ('nightly', 'manual')),
  run_by       uuid,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  totals       jsonb NOT NULL DEFAULT '{}'::jsonb,
  error        text
);
CREATE INDEX IF NOT EXISTS idx_eligibility_batch_runs_date ON eligibility_batch_runs(service_date, started_at DESC);
DO $$ BEGIN
  IF to_regclass('eligibility_checks') IS NOT NULL THEN
    ALTER TABLE eligibility_checks ADD COLUMN IF NOT EXISTS batch_run_id uuid;
    ALTER TABLE eligibility_checks DROP CONSTRAINT IF EXISTS eligibility_checks_status_check;
    ALTER TABLE eligibility_checks ADD CONSTRAINT eligibility_checks_status_check
      CHECK (status IN ('active', 'inactive', 'unknown', 'error', 'incomplete'));
    CREATE INDEX IF NOT EXISTS idx_eligibility_checks_appointment ON eligibility_checks(appointment_id, checked_at DESC);
  END IF;
END $$;
