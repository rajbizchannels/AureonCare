-- Migration 145: claim status (X12 276/277).
--
-- Per practice schema (template + every tenant):
--   claim_status_checks   each status answer from the payer (manual "Check status" or the nightly sweep)
--   claims.payer_status, payer_status_text, payer_status_at, payer_claim_number   the latest answer
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.
-- Tenant-runner twin: tenant/047_claim_status.sql.

SET search_path TO public;

-- New practices are cloned from `template` table by table: register the new table so they get it.
INSERT INTO control.tenant_tables (table_name, sort_order) VALUES ('claim_status_checks', 715)
ON CONFLICT (table_name) DO NOTHING;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.patients', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.claim_status_checks (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), claim_id uuid NOT NULL,
      category varchar(20) NOT NULL CHECK (category IN ('received', 'accepted', 'pending', 'info_requested', 'paid', 'denied', 'finalized', 'rejected', 'not_found', 'error', 'incomplete')),
      category_code varchar(6), status_code varchar(10), status_text text, billed_amount numeric(12,2), paid_amount numeric(12,2),
      check_number varchar(60), check_date date, payer_claim_number varchar(60), effective_date date, message text,
      trigger varchar(10) NOT NULL DEFAULT 'manual' CHECK (trigger IN ('manual', 'nightly')),
      checked_by uuid, checked_at timestamptz NOT NULL DEFAULT now())$q$, s);
    EXECUTE format('CREATE INDEX IF NOT EXISTS idx_claim_status_checks_claim ON %I.claim_status_checks(claim_id, checked_at DESC)', s);
    IF to_regclass(format('%I.claims', s)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I.claims ADD COLUMN IF NOT EXISTS payer_status varchar(20)', s);
      EXECUTE format('ALTER TABLE %I.claims ADD COLUMN IF NOT EXISTS payer_status_text text', s);
      EXECUTE format('ALTER TABLE %I.claims ADD COLUMN IF NOT EXISTS payer_status_at timestamptz', s);
      EXECUTE format('ALTER TABLE %I.claims ADD COLUMN IF NOT EXISTS payer_claim_number varchar(60)', s);
    END IF;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (47, %L) ON CONFLICT (version) DO NOTHING', s, '047_claim_status.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '145 claim status: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('145_claim_status.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
