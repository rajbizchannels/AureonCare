-- Migration 127: one practice per VERIFIED email domain; identity fields on the user account.
--
-- 1. public.practice_domains (migration 080) had a unique index on LOWER(domain) across every
--    row, verified or not. That let the first practice to TYPE a domain hold it forever without
--    ever proving control, and blocked the real owner. The rule now:
--      * any number of practices may register (claim) the same domain while nobody has verified it,
--      * at most one practice can hold it VERIFIED (partial unique index), and
--      * a practice cannot register the same domain twice.
--    Self-serve sign-up refuses an email at a domain some practice has verified
--    (routes/signup.js); an unverified claim blocks nobody.
--
-- 2. public.users gains date_of_birth, gender, address, city, state and zip, so a person's
--    identity (name, date of birth, gender, phone, email, address) can be kept the same on the
--    account and on their patient chart(s) and provider record (services/identitySync.js).
--    Column types match the tenant patients table, so values copy across without truncation.
--    Existing values are copied by backend/scripts/reconcile-identities.js (dry run by default).
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.

SET search_path TO public;

-- ── 1. Domain claims ──────────────────────────────────────────────────────────
DO $pd$
BEGIN
  IF to_regclass('public.practice_domains') IS NULL THEN
    RAISE NOTICE '127: public.practice_domains is missing (migration 080 not applied) - skipped';
    RETURN;
  END IF;
  -- Two practices could not both hold a verified domain before (the old index was global),
  -- so the new partial index cannot fail on existing rows.
  EXECUTE 'DROP INDEX IF EXISTS public.idx_practice_domains_domain';
  EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS idx_practice_domains_verified_domain
             ON public.practice_domains (LOWER(domain)) WHERE verified_at IS NOT NULL';
  EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS idx_practice_domains_practice_domain
             ON public.practice_domains (practice_id, LOWER(domain))';
  EXECUTE 'CREATE INDEX IF NOT EXISTS idx_practice_domains_domain_lookup
             ON public.practice_domains (LOWER(domain))';
END $pd$;

-- ── 2. Identity fields on the account ─────────────────────────────────────────
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS date_of_birth date;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS gender varchar(20);
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS address text;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS city varchar(100);
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS state varchar(2);
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS zip varchar(10);

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('127_verified_domains_identity_fields.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
