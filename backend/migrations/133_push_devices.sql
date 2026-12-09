-- Migration 133: phones that receive push notifications from the AureonCare app.
--
-- Shared (public): push_devices — one row per Expo push token. A token belongs to one account
-- (users.id; patients.id = users.id), so staff and patients share the table. A token that Expo
-- reports as no longer registered, or that its owner signs out of, is disabled, not deleted.
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run. No tenant twin.

SET search_path TO public;

CREATE TABLE IF NOT EXISTS public.push_devices (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL,
  practice_id  uuid,
  token        text NOT NULL UNIQUE,
  platform     text NOT NULL DEFAULT 'unknown' CHECK (platform IN ('ios', 'android', 'web', 'unknown')),
  app_version  text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  disabled_at  timestamptz,
  disabled_reason text
);
CREATE INDEX IF NOT EXISTS push_devices_user_live_idx ON public.push_devices (user_id) WHERE disabled_at IS NULL;

-- Server-side only: the API reaches it through its own pool, never through PostgREST.
ALTER TABLE public.push_devices ENABLE ROW LEVEL SECURITY;
DO $rv$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE 'REVOKE ALL ON public.push_devices FROM anon'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE 'REVOKE ALL ON public.push_devices FROM authenticated'; END IF;
END $rv$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('133_push_devices.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
