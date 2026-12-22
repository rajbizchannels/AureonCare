-- Migration 141: European e-prescribing.
--
-- public.providers.prescriber_registration_id   LANR / RPPS / colegiado / cédula / förskrivarkod
-- Per practice schema (template + every tenant):
--   patients.national_health_id      KVNR / NIR / codice fiscale / CIP / número de utente / personnummer
--   prescriptions.national_product_code, erx_network, erx_reference, erx_access_code (sealed), erx_simulated
-- Settings are stored in vendor_integration_settings (vendor_type 'eu_erx'); no table needed.
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.
-- Tenant-runner twin: tenant/043_eu_eprescribing.sql.

SET search_path TO public;

ALTER TABLE public.providers ADD COLUMN IF NOT EXISTS prescriber_registration_id varchar(40);

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.prescriptions', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format('SET search_path TO %I, public', s);
    EXECUTE $ddl$
ALTER TABLE patients ADD COLUMN IF NOT EXISTS national_health_id varchar(30);
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS national_product_code varchar(30);
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS erx_network varchar(60);
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS erx_reference text;
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS erx_access_code text;
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS erx_simulated boolean NOT NULL DEFAULT false;
$ddl$;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (43, %L) ON CONFLICT (version) DO NOTHING', s, '043_eu_eprescribing.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '141 EU e-prescribing: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('141_eu_eprescribing.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
