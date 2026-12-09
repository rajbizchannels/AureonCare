-- Migration 134: patients can keep cards with their practice for later payments.
--
-- Per practice schema (template + every tenant):
--   patients.stripe_customer_id  varchar(255) — the patient's Customer on the PRACTICE's own Stripe account
--                                (Stripe Connect, direct charges). Cards live at Stripe; only this id is stored.
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.
-- Tenant-runner twin: tenant/037_saved_cards.sql.

SET search_path TO public;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.patients', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format('ALTER TABLE %I.patients ADD COLUMN IF NOT EXISTS stripe_customer_id varchar(255)', s);
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS idx_patients_stripe_customer ON %I.patients (stripe_customer_id) WHERE stripe_customer_id IS NOT NULL', s);
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (37, %L) ON CONFLICT (version) DO NOTHING', s, '037_saved_cards.sql');
    done := done + 1;
  END LOOP;
  RAISE NOTICE '134 saved cards: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('134_saved_cards.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
