-- Migration 152: WhatsApp appointment buttons (Confirm / Reschedule / Cancel).
--
-- public.whatsapp_appointment_actions
--   One row per WhatsApp reminder or booking message sent with buttons. The buttons carry the
--   row's random token, so a tap finds the practice and appointment without trusting anything
--   else in the message. Only the number the message went to may use it, and it expires a day
--   after the appointment.
--
-- Per practice schema (template + every tenant), on appointments:
--   confirmed_at   when the patient confirmed
--   responded_via  where the patient confirmed or cancelled from ('whatsapp'), for the badge
--
-- The switch itself lives in public.practices.setup → whatsappAppointmentButtons (off by default).
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.
-- Tenant-runner twin: tenant/052_whatsapp_appointment_buttons.sql.

SET search_path TO public;

CREATE TABLE IF NOT EXISTS public.whatsapp_appointment_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token text NOT NULL UNIQUE,
  practice_id uuid NOT NULL,
  schema_name text NOT NULL,
  appointment_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  phone_digits text NOT NULL,
  template_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  last_action text,
  last_action_at timestamptz,
  last_wa_message_id text
);
CREATE INDEX IF NOT EXISTS whatsapp_appointment_actions_appt_idx ON public.whatsapp_appointment_actions (appointment_id);
CREATE INDEX IF NOT EXISTS whatsapp_appointment_actions_expiry_idx ON public.whatsapp_appointment_actions (expires_at);
DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_appointment_actions TO aureoncare_app;
  END IF;
END $g$;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.appointments', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format('ALTER TABLE %I.appointments ADD COLUMN IF NOT EXISTS confirmed_at timestamptz', s);
    EXECUTE format('ALTER TABLE %I.appointments ADD COLUMN IF NOT EXISTS responded_via varchar(20)', s);
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (52, %L) ON CONFLICT (version) DO NOTHING', s, '052_whatsapp_appointment_buttons.sql');
    done := done + 1;
  END LOOP;
  RAISE NOTICE '152 WhatsApp appointment buttons: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('152_whatsapp_appointment_buttons.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
