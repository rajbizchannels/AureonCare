-- Migration 155: admins reset a staff member's two-factor authentication, with a recorded reason.
--
-- public.mfa_resets  one row per reset: who, by whom, why (category + written reason), and from where.
--                    Kept for the account's lifetime and listed in Users → (person) → 2FA reset history.
--                    The same event also goes to the practice's audit log.
--
-- Idempotent.

CREATE TABLE IF NOT EXISTS public.mfa_resets (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practice_id  uuid NOT NULL,
  user_id      uuid NOT NULL,
  reset_by     uuid NOT NULL,
  category     varchar(40) NOT NULL
               CHECK (category IN ('lost_device', 'new_device', 'locked_out', 'security_concern', 'other')),
  reason       text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 10 AND 1000),
  ip_address   varchar(64),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mfa_resets_user_idx ON public.mfa_resets (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS mfa_resets_practice_idx ON public.mfa_resets (practice_id, created_at DESC);

DO $g$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
    -- No UPDATE or DELETE: the history cannot be edited.
    -- Default privileges may have granted more; take it back explicitly.
    REVOKE UPDATE, DELETE, TRUNCATE ON public.mfa_resets FROM aureoncare_app;
    GRANT SELECT, INSERT ON public.mfa_resets TO aureoncare_app;
  END IF;
END $g$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('155_mfa_resets.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
