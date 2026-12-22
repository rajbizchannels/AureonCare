-- Migration 146: visit recording (AI scribe).
--
-- Per practice schema (template + every tenant):
--   recording_consents      the patient's (or guardian's) agreement to record a visit: how, who recorded it, when withdrawn
--   scribe_transcriptions   one row per audio segment transcribed: provider, size, length (no audio and no text are kept)
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.
-- Tenant-runner twin: tenant/048_visit_recording.sql.

SET search_path TO public;

-- New practices are cloned from `template` table by table: register the new tables so they get them.
INSERT INTO control.tenant_tables (table_name, sort_order) VALUES ('recording_consents', 716), ('scribe_transcriptions', 717)
ON CONFLICT (table_name) DO NOTHING;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.patients', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.recording_consents (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), patient_id uuid NOT NULL, appointment_id uuid,
      method varchar(12) NOT NULL CHECK (method IN ('verbal', 'written', 'portal')),
      given_by varchar(12) NOT NULL DEFAULT 'patient' CHECK (given_by IN ('patient', 'guardian', 'representative')),
      recorded_by uuid, created_at timestamptz NOT NULL DEFAULT now(), withdrawn_at timestamptz)$q$, s);
    EXECUTE format('CREATE INDEX IF NOT EXISTS idx_recording_consents_patient ON %I.recording_consents(patient_id, created_at DESC)', s);
    EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.scribe_transcriptions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), consent_id uuid NOT NULL, patient_id uuid NOT NULL, user_id uuid,
      provider varchar(20) NOT NULL, segment integer NOT NULL DEFAULT 0, bytes integer, seconds numeric(8,1),
      status varchar(10) NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'failed')), error text,
      created_at timestamptz NOT NULL DEFAULT now())$q$, s);
    EXECUTE format('CREATE INDEX IF NOT EXISTS idx_scribe_transcriptions_consent ON %I.scribe_transcriptions(consent_id, segment)', s);
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (48, %L) ON CONFLICT (version) DO NOTHING', s, '048_visit_recording.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '146 visit recording: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('146_visit_recording.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
