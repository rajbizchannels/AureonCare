-- Migration 154: Integration API v1 (/api/v1) — scoped API keys and webhooks.
--
-- public.practice_api_keys   gains scopes beyond 'import' (patients:read, appointments:write, …), plus:
--                              role         the practice role the key acts as; each call is also checked
--                                           against that role's permissions (Settings → Roles & Permissions)
--                              expires_at   when the key stops working (null = no time limit)
--                              allowed_ips  optional IP / CIDR allowlist
-- public.webhook_endpoints   a practice's webhook subscriptions: URL, events, signing secret (sealed)
-- public.webhook_deliveries  one row per event per endpoint: attempts, last response, next retry.
--                            Payloads carry ids and event types only, never patient details: the
--                            receiver fetches the record with its API key.
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run. No tenant-schema changes.

SET search_path TO public;

ALTER TABLE public.practice_api_keys ADD COLUMN IF NOT EXISTS role varchar(40);
ALTER TABLE public.practice_api_keys ADD COLUMN IF NOT EXISTS expires_at timestamptz;
ALTER TABLE public.practice_api_keys ADD COLUMN IF NOT EXISTS allowed_ips text[];

CREATE TABLE IF NOT EXISTS public.webhook_endpoints (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practice_id      uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  url              text NOT NULL,
  description      varchar(200),
  events           text[] NOT NULL DEFAULT ARRAY[]::text[],
  secret_sealed    text NOT NULL,
  secret_prefix    varchar(16) NOT NULL,
  is_active        boolean NOT NULL DEFAULT true,
  disabled_reason  text,
  failure_streak   int NOT NULL DEFAULT 0,
  last_success_at  timestamptz,
  last_failure_at  timestamptz,
  created_by       uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_by_key   uuid REFERENCES public.practice_api_keys(id) ON DELETE SET NULL,
  expires_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz
);
ALTER TABLE public.webhook_endpoints ADD COLUMN IF NOT EXISTS expires_at timestamptz;
CREATE INDEX IF NOT EXISTS idx_webhook_endpoints_practice ON public.webhook_endpoints (practice_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.webhook_deliveries (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  endpoint_id      uuid NOT NULL REFERENCES public.webhook_endpoints(id) ON DELETE CASCADE,
  practice_id      uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  event_id         varchar(40) NOT NULL,
  event_type       varchar(60) NOT NULL,
  payload          jsonb NOT NULL,
  status           varchar(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'failed')),
  attempts         int NOT NULL DEFAULT 0,
  next_attempt_at  timestamptz NOT NULL DEFAULT now(),
  last_status_code int,
  last_error       text,
  delivered_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_due ON public.webhook_deliveries (next_attempt_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_endpoint ON public.webhook_deliveries (endpoint_id, created_at DESC);

DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.webhook_endpoints, public.webhook_deliveries TO aureoncare_app;
  END IF;
END $g$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('154_integration_api.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
