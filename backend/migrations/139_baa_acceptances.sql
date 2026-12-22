-- Migration 139: the practice Business Associate Agreement (frontend/public/baa.html).
--
-- US practices accept the BAA when they sign up (trial or paid) or later under Settings. Each
-- acceptance is kept, never overwritten: who signed which version, for which legal entity, and when.
-- control.signup_intents.baa holds what the person typed at sign-up until the workspace exists.
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.

SET search_path TO public;

CREATE TABLE IF NOT EXISTS public.baa_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practice_id uuid NOT NULL,
  baa_version varchar(20) NOT NULL,
  entity_name varchar(200) NOT NULL,
  entity_address text NOT NULL,
  signer_name varchar(160) NOT NULL,
  signer_title varchar(160) NOT NULL,
  notice_email varchar(254) NOT NULL,
  part2_program boolean NOT NULL DEFAULT false,
  source varchar(20) NOT NULL DEFAULT 'settings',
  accepted_by uuid,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  ip_address varchar(64),
  user_agent varchar(400)
);
CREATE INDEX IF NOT EXISTS idx_baa_acceptances_practice ON public.baa_acceptances (practice_id, accepted_at DESC);

ALTER TABLE control.signup_intents ADD COLUMN IF NOT EXISTS baa jsonb;

DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
    EXECUTE 'GRANT SELECT, INSERT ON public.baa_acceptances TO aureoncare_app';
  END IF;
END $g$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('139_baa_acceptances.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
