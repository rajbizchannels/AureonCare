-- Migration 132: appointment types remember their earlier names.
--
-- Per practice schema (template + every tenant):
--   appointment_types.previous_names  text[] — names this type had before a rename. Appointments store
--                                     their type by name, so one booked before a rename is matched
--                                     through this list and shown as "Old name (renamed to New name)".
--
--   form_templates                    specialty-pack forms the practice has not customised: their "current
--                                     medicines" question becomes the medication picker (search, chips, typed
--                                     entries), as the standard intake form did in 126. Old answers still show.
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.
-- Tenant-runner twin: tenant/036_type_renames.sql.

SET search_path TO public;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.appointment_types', s)) IS NULL OR to_regclass(format('%I.form_templates', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format('SET search_path TO %I, public', s);
    EXECUTE $ddl$
ALTER TABLE IF EXISTS appointment_types ADD COLUMN IF NOT EXISTS previous_names text[] NOT NULL DEFAULT '{}';
$ddl$;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = s AND table_name = 'form_templates' AND column_name = 'source_pack') THEN
      EXECUTE $dml$
UPDATE form_templates t
   SET fields = (
         SELECT jsonb_agg(CASE
                  WHEN f->>'type' = 'textarea'
                   AND f->>'id' IN ('medications', 'current_medications', 'current_meds', 'current_medication', 'medicines')
                   AND lower(COALESCE(f->>'label', '')) NOT LIKE '%allerg%'
                    THEN f || '{"type":"medication_list"}'::jsonb
                  ELSE f END ORDER BY ord)
           FROM jsonb_array_elements(t.fields) WITH ORDINALITY AS e(f, ord)),
       updated_at = NOW()
 WHERE t.source_pack IS NOT NULL
   AND COALESCE(t.is_customised, false) = false
   AND jsonb_typeof(t.fields) = 'array'
   AND jsonb_array_length(t.fields) > 0
   AND EXISTS (SELECT 1 FROM jsonb_array_elements(t.fields) f
                WHERE f->>'type' = 'textarea'
                  AND f->>'id' IN ('medications', 'current_medications', 'current_meds', 'current_medication', 'medicines'));
$dml$;
    END IF;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (36, %L) ON CONFLICT (version) DO NOTHING', s, '036_type_renames.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '132 type renames + pack medication pickers: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('132_type_renames.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
