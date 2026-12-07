-- Migration 122: room for sealed integration secrets.
--
-- OAuth tokens, client secrets, API keys and passwords of connected services are now stored sealed
-- (AES-256-GCM, backend/utils/secretBox.js), which makes them longer than the plain values. Two tables
-- capped those columns at 255 / 500 characters; they become text. No data changes here: existing plain
-- values keep working, and `npm run secrets:encrypt` seals them.
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run. The tenant runner's
-- equivalent is tenant/028_sealed_integration_secrets.sql.

SET search_path TO public;

DO $fan$
DECLARE s text; done int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    EXECUTE format('SET search_path TO %I, public', s);
    EXECUTE $ddl$
ALTER TABLE IF EXISTS backup_provider_settings ALTER COLUMN client_secret TYPE text;
ALTER TABLE IF EXISTS vendor_integration_settings ALTER COLUMN api_key TYPE text;
ALTER TABLE IF EXISTS vendor_integration_settings ALTER COLUMN api_secret TYPE text;
ALTER TABLE IF EXISTS vendor_integration_settings ALTER COLUMN client_secret TYPE text;
ALTER TABLE IF EXISTS vendor_integration_settings ALTER COLUMN password TYPE text;
$ddl$;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (28, %L) ON CONFLICT (version) DO NOTHING', s, '028_sealed_integration_secrets.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '122 sealed integration secrets: applied in % schema(s)', done;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('122_sealed_integration_secrets.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
