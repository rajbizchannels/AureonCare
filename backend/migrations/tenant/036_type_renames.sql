-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 132.
-- Appointment types remember the names they had before a rename, so older appointments still match.
ALTER TABLE IF EXISTS appointment_types ADD COLUMN IF NOT EXISTS previous_names text[] NOT NULL DEFAULT '{}';
-- Specialty-pack forms the practice has not customised: "current medicines" becomes the medication picker.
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
