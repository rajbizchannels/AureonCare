-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants): it runs inside each
-- practice schema with unqualified names. For production, paste the matching global migration instead.
-- Intake forms: "current medications" becomes a medication list (search + chips + typed) and the
-- insurance company questions become payer pickers (the practice's payers + typed). Global migration 126.
-- Only library templates the practice has not customised; data only, no schema change.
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
