-- Migration 124: deleting a catalogue entry keeps it for the records that already use it.
--
-- In every practice schema and the template: appointment_types, appointment_type_config,
-- service_categories, healthcare_offerings and form_templates gain deleted_at. Deleting one of these
-- now turns it off and stamps deleted_at instead of removing the row, so pickers leave it out while
-- appointments, form submissions, invoices and claims keep showing it by name.
--
-- appointment_types.name was unique across every row. It is now unique only among types that are not
-- deleted, so a practice can create a new type with the name of one it deleted.
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run. The tenant runner's
-- equivalent is tenant/029_catalogue_soft_delete.sql.

SET search_path TO public;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.appointment_types', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format('SET search_path TO %I, public', s);
    EXECUTE $ddl$
ALTER TABLE IF EXISTS appointment_types ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE IF EXISTS appointment_type_config ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE IF EXISTS service_categories ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE IF EXISTS healthcare_offerings ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE IF EXISTS form_templates ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE IF EXISTS appointment_types DROP CONSTRAINT IF EXISTS appointment_types_name_key;
DO $at$ BEGIN
  IF to_regclass('appointment_types') IS NOT NULL THEN
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS appointment_types_name_live_key ON appointment_types (name) WHERE deleted_at IS NULL';
  END IF;
END $at$;
$ddl$;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (29, %L) ON CONFLICT (version) DO NOTHING', s, '029_catalogue_soft_delete.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '124 catalogue soft delete: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('124_catalogue_soft_delete.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
