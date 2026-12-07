-- Migration 126: intake form fields for medicines and insurance payers.
--
-- Two new form field types: `medication_list` (search the medication catalogue, pick several as
-- chips, or type a medicine that is not listed) and `payer` (the practice's insurance payers in a
-- dropdown, or a typed name). The library's Patient Intake Questionnaire switches its "current
-- medications" question to the first, and the Insurance Verification Form its two insurance
-- company questions to the second — only where the practice has not customised the template.
-- Data only, no schema change; answers already given as text are still shown (one medicine per line).
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run. The tenant runner's
-- equivalent is tenant/031_intake_medication_payer_fields.sql.

SET search_path TO public;

DO $fan$
DECLARE s text; done int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.form_templates', s)) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('SET search_path TO %I, public', s);
    EXECUTE $dml$
UPDATE form_templates t
   SET fields = (
         SELECT jsonb_agg(CASE
                  WHEN t.slug = 'patient-intake-questionnaire' AND f->>'id' = 'medications_list' AND f->>'type' = 'textarea'
                    THEN f || '{"type":"medication_list"}'::jsonb
                  WHEN t.slug = 'insurance-verification' AND f->>'id' IN ('primary_insurer', 'secondary_insurer') AND f->>'type' = 'text'
                    THEN f || '{"type":"payer"}'::jsonb
                  ELSE f END ORDER BY ord)
           FROM jsonb_array_elements(t.fields) WITH ORDINALITY AS e(f, ord)),
       updated_at = NOW()
 WHERE t.slug IN ('patient-intake-questionnaire', 'insurance-verification')
   AND COALESCE(t.is_customised, false) = false
   AND jsonb_typeof(t.fields) = 'array'
   AND jsonb_array_length(t.fields) > 0;
$dml$;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (31, %L) ON CONFLICT (version) DO NOTHING', s, '031_intake_medication_payer_fields.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '126 intake medication/payer fields: applied in % schema(s)', done;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('126_intake_medication_payer_fields.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
