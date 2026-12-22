-- Migration 131: patient rescheduling, manual payments against invoices, self-service account deletion.
--
-- Per practice schema (template + every tenant):
--   appointments      previous_start_time, rescheduled_at, rescheduled_by, reschedule_count — a moved
--                     appointment keeps its id (so a deposit stays on its invoice) and remembers the move.
--   billing_payments  recorded_by, voided_at, voided_by, void_reason; payment method 'bank_transfer' and
--                     status 'voided' are allowed (the CHECK constraints are widened where present).
-- Shared:
--   public.users      deleted_at; status 'deleted' is allowed where a CHECK constraint limits status.
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.
-- Tenant-runner twin: tenant/035_reschedule_manual_payments.sql.

SET search_path TO public;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.appointments', s)) IS NULL OR to_regclass(format('%I.billing_payments', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format('SET search_path TO %I, public', s);
    EXECUTE $ddl$
ALTER TABLE IF EXISTS appointments ADD COLUMN IF NOT EXISTS previous_start_time timestamp without time zone;
ALTER TABLE IF EXISTS appointments ADD COLUMN IF NOT EXISTS rescheduled_at timestamptz;
ALTER TABLE IF EXISTS appointments ADD COLUMN IF NOT EXISTS rescheduled_by uuid;
ALTER TABLE IF EXISTS appointments ADD COLUMN IF NOT EXISTS reschedule_count integer NOT NULL DEFAULT 0;
ALTER TABLE IF EXISTS billing_payments ADD COLUMN IF NOT EXISTS recorded_by uuid;
ALTER TABLE IF EXISTS billing_payments ADD COLUMN IF NOT EXISTS voided_at timestamptz;
ALTER TABLE IF EXISTS billing_payments ADD COLUMN IF NOT EXISTS voided_by uuid;
ALTER TABLE IF EXISTS billing_payments ADD COLUMN IF NOT EXISTS void_reason text;
DO $cc$
DECLARE def text;
BEGIN
  IF to_regclass('billing_payments') IS NULL THEN RETURN; END IF;
  SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
   WHERE conrelid = to_regclass('billing_payments') AND conname = 'billing_payments_payment_method_check';
  IF def IS NOT NULL AND position('bank_transfer' in def) = 0 THEN
    ALTER TABLE billing_payments DROP CONSTRAINT billing_payments_payment_method_check;
    IF position('ARRAY[' in def) > 0 THEN
      EXECUTE 'ALTER TABLE billing_payments ADD CONSTRAINT billing_payments_payment_method_check '
        || replace(def, 'ARRAY[', 'ARRAY[''bank_transfer''::character varying, ');
    END IF;
  END IF;
  SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
   WHERE conrelid = to_regclass('billing_payments') AND conname = 'billing_payments_status_check';
  IF def IS NOT NULL AND position('voided' in def) = 0 THEN
    ALTER TABLE billing_payments DROP CONSTRAINT billing_payments_status_check;
    IF position('ARRAY[' in def) > 0 THEN
      EXECUTE 'ALTER TABLE billing_payments ADD CONSTRAINT billing_payments_status_check '
        || replace(def, 'ARRAY[', 'ARRAY[''voided''::character varying, ');
    END IF;
  END IF;
END $cc$;
$ddl$;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (35, %L) ON CONFLICT (version) DO NOTHING', s, '035_reschedule_manual_payments.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '131 reschedule + manual payments: applied in % schema(s); % skipped', done, skipped;
END $fan$;

-- Self-service account deletion: the account row stays (records name the staff who wrote them),
-- emptied of sign-in data and marked deleted.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
DO $us$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
            WHERE conrelid = 'public.users'::regclass AND contype = 'c'
              AND pg_get_constraintdef(oid) ILIKE '%status%' AND position('deleted' in pg_get_constraintdef(oid)) = 0 LOOP
    EXECUTE format('ALTER TABLE public.users DROP CONSTRAINT %I', c.conname);
    IF position('ARRAY[' in c.def) > 0 THEN
      EXECUTE format('ALTER TABLE public.users ADD CONSTRAINT %I ', c.conname)
        || replace(c.def, 'ARRAY[', 'ARRAY[''deleted''::character varying, ');
    END IF;
  END LOOP;
END $us$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('131_reschedule_payments_account_deletion.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
