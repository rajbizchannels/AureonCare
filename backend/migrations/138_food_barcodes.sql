-- Migration 138: barcodes on practice foods, for scanning packaged food into the food diary.
--
-- Per practice schema (template + every tenant):
--   practice_foods.gtin   the product's GTIN as 14 digits (EAN-13 / UPC-A padded), unique when set
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.
-- Tenant-runner twin: tenant/041_food_barcodes.sql.

SET search_path TO public;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.practice_foods', s)) IS NULL THEN
      skipped := skipped + 1; CONTINUE;
    END IF;
    EXECUTE format('SET search_path TO %I, public', s);
    EXECUTE $ddl$
ALTER TABLE practice_foods ADD COLUMN IF NOT EXISTS gtin varchar(14);
CREATE UNIQUE INDEX IF NOT EXISTS practice_foods_gtin_uq ON practice_foods (gtin) WHERE gtin IS NOT NULL;
$ddl$;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (41, %L) ON CONFLICT (version) DO NOTHING', s, '041_food_barcodes.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '138 food barcodes: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('138_food_barcodes.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
