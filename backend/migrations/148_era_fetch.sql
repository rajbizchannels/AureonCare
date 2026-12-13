-- Migration 148: ERA auto-fetch from the clearinghouse.
--
-- Per practice schema (template + every tenant):
--   era_fetches   each remittance (835) file seen in the clearinghouse mailbox: imported, duplicate,
--                 skipped (not an 835) or failed (tried again next time). One row per (source, file_name).
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.
-- Tenant-runner twin: tenant/049_era_fetch.sql.

SET search_path TO public;

INSERT INTO control.tenant_tables (table_name, sort_order) VALUES ('era_fetches', 718)
ON CONFLICT (table_name) DO NOTHING;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.patients', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.era_fetches (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      source varchar(20) NOT NULL CHECK (source IN ('optum', 'availity', 'ssi_group')),
      file_name varchar(255) NOT NULL,
      status varchar(10) NOT NULL CHECK (status IN ('imported', 'duplicate', 'skipped', 'failed')),
      era_number varchar(30), payer_name varchar(120), check_number varchar(60), total_amount numeric(12,2),
      postings integer NOT NULL DEFAULT 0, unmatched integer NOT NULL DEFAULT 0, message text,
      trigger varchar(10) NOT NULL DEFAULT 'manual' CHECK (trigger IN ('manual', 'nightly')),
      fetched_by uuid, fetched_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (source, file_name))$q$, s);
    EXECUTE format('CREATE INDEX IF NOT EXISTS idx_era_fetches_at ON %I.era_fetches(fetched_at DESC)', s);
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (49, %L) ON CONFLICT (version) DO NOTHING', s, '049_era_fetch.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '148 ERA fetch: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('148_era_fetch.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
