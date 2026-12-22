-- Migration 135: appointment reminders by push, and autopay with a saved card.
--
-- Per practice schema (template + every tenant):
--   reminder_deliveries.channel     also 'push' (the 24-hour reminder to the patient's and provider's phones)
--   patients.autopay_payment_method_id / autopay_consented_at / autopay_consent_text
--                                   the saved card (Stripe PaymentMethod on the practice's account) the patient
--                                   chose to pay new invoices automatically, and their consent
--   billing_invoices.autopay_attempted_at / autopay_status / autopay_error
--                                   one automatic charge attempt per invoice, and how it went
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.
-- Tenant-runner twin: tenant/038_push_reminders_autopay.sql.

SET search_path TO public;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.patients', s)) IS NULL OR to_regclass(format('%I.billing_invoices', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    IF to_regclass(format('%I.reminder_deliveries', s)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I.reminder_deliveries DROP CONSTRAINT IF EXISTS reminder_deliveries_channel_check', s);
      EXECUTE format($c$ALTER TABLE %I.reminder_deliveries ADD CONSTRAINT reminder_deliveries_channel_check CHECK (channel IN ('in_app', 'email', 'whatsapp', 'push'))$c$, s);
    END IF;
    EXECUTE format('ALTER TABLE %I.patients ADD COLUMN IF NOT EXISTS autopay_payment_method_id varchar(255)', s);
    EXECUTE format('ALTER TABLE %I.patients ADD COLUMN IF NOT EXISTS autopay_consented_at timestamptz', s);
    EXECUTE format('ALTER TABLE %I.patients ADD COLUMN IF NOT EXISTS autopay_consent_text text', s);
    EXECUTE format('ALTER TABLE %I.billing_invoices ADD COLUMN IF NOT EXISTS autopay_attempted_at timestamptz', s);
    EXECUTE format('ALTER TABLE %I.billing_invoices ADD COLUMN IF NOT EXISTS autopay_status varchar(20)', s);
    EXECUTE format('ALTER TABLE %I.billing_invoices ADD COLUMN IF NOT EXISTS autopay_error text', s);
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (38, %L) ON CONFLICT (version) DO NOTHING', s, '038_push_reminders_autopay.sql');
    done := done + 1;
  END LOOP;
  RAISE NOTICE '135 push reminders + autopay: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('135_push_reminders_autopay.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
