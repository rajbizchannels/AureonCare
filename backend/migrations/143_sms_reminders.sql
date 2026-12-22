-- Migration 143: SMS appointment reminders.
--
-- Per practice schema (template + every tenant):
--   reminder_deliveries.channel     accepts 'sms'
--   notification_preferences        opted_out_at: set when the patient replies STOP (the carrier blocks further texts)
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.
-- Tenant-runner twin: tenant/045_sms_reminders.sql.

SET search_path TO public;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.patients', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    IF to_regclass(format('%I.reminder_deliveries', s)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I.reminder_deliveries DROP CONSTRAINT IF EXISTS reminder_deliveries_channel_check', s);
      EXECUTE format($q$ALTER TABLE %I.reminder_deliveries ADD CONSTRAINT reminder_deliveries_channel_check CHECK (channel IN ('in_app', 'email', 'whatsapp', 'push', 'sms'))$q$, s);
    END IF;
    IF to_regclass(format('%I.notification_preferences', s)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I.notification_preferences ADD COLUMN IF NOT EXISTS opted_out_at timestamptz', s);
    END IF;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (45, %L) ON CONFLICT (version) DO NOTHING', s, '045_sms_reminders.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '143 sms reminders: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('143_sms_reminders.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
