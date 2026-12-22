-- Migration 125: specialty-pack rows remember their pack's own key (source_key).
--
-- Packs can now be applied in German, French, Spanish or Arabic (data/specialty-packs/i18n), so the name a
-- category, appointment type or offering is stored under is no longer the key the pack knows it by. source_key
-- holds that key (the English natural key), so a later upgrade, a "replace" of the earlier specialty, or a
-- change of the practice's language still recognises the rows the pack created. Rows seeded before this were
-- written in English, so source_key is backfilled from name for every pack-created row.
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run. The tenant runner's equivalent is
-- tenant/030_pack_source_key.sql.

SET search_path TO public;

DO $fan$
DECLARE s text; t text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.healthcare_offerings', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    FOREACH t IN ARRAY ARRAY['service_categories', 'appointment_types', 'healthcare_offerings'] LOOP
      IF to_regclass(format('%I.%I', s, t)) IS NULL THEN CONTINUE; END IF;
      EXECUTE format('ALTER TABLE %I.%I ADD COLUMN IF NOT EXISTS source_key varchar(255)', s, t);
      EXECUTE format('UPDATE %I.%I SET source_key = name WHERE source_pack IS NOT NULL AND source_key IS NULL', s, t);
      EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I.%I (source_key) WHERE source_key IS NOT NULL', 'idx_' || t || '_source_key', s, t);
    END LOOP;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (30, %L) ON CONFLICT (version) DO NOTHING', s, '030_pack_source_key.sql');
    done := done + 1;
  END LOOP;
  RAISE NOTICE '125 pack source_key: applied in % schema(s), % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('125_pack_source_key.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
