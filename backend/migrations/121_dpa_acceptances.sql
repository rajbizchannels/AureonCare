-- Migration 121: self-serve Data Processing Agreement — a record of each practice's acceptance.
--
-- The DPA (frontend/public/dpa.html) forms part of the Terms of Service for every customer. A practice
-- administrator can also accept it in the app (Settings → Data processing agreement), giving the
-- legal entity, the signer and an address for subprocessor-change notices. Each acceptance is kept
-- (never overwritten), so the history shows who accepted which version and when.
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.

SET search_path TO public;

CREATE TABLE IF NOT EXISTS public.dpa_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practice_id uuid NOT NULL,
  dpa_version varchar(20) NOT NULL,
  subprocessors_version varchar(20) NOT NULL,
  entity_name varchar(200) NOT NULL,
  entity_address text NOT NULL,
  signer_name varchar(160) NOT NULL,
  signer_title varchar(160),
  notice_email varchar(254) NOT NULL,
  accepted_by uuid,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  ip_address varchar(64),
  user_agent varchar(400)
);
CREATE INDEX IF NOT EXISTS idx_dpa_acceptances_practice ON public.dpa_acceptances (practice_id, accepted_at DESC);

DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
    EXECUTE 'GRANT SELECT, INSERT ON public.dpa_acceptances TO aureoncare_app';
  END IF;
END $g$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('121_dpa_acceptances.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
