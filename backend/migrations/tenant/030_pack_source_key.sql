-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants): it runs inside each
-- practice schema with unqualified names. For production, paste the matching global migration instead.
-- Specialty-pack rows remember their pack's own key, whatever language they were written in (global migration 125).

ALTER TABLE IF EXISTS service_categories   ADD COLUMN IF NOT EXISTS source_key varchar(255);
ALTER TABLE IF EXISTS appointment_types    ADD COLUMN IF NOT EXISTS source_key varchar(255);
ALTER TABLE IF EXISTS healthcare_offerings ADD COLUMN IF NOT EXISTS source_key varchar(255);

DO $$
BEGIN
  IF to_regclass('service_categories') IS NOT NULL THEN
    UPDATE service_categories SET source_key = name WHERE source_pack IS NOT NULL AND source_key IS NULL;
    CREATE INDEX IF NOT EXISTS idx_service_categories_source_key ON service_categories (source_key) WHERE source_key IS NOT NULL;
  END IF;
  IF to_regclass('appointment_types') IS NOT NULL THEN
    UPDATE appointment_types SET source_key = name WHERE source_pack IS NOT NULL AND source_key IS NULL;
    CREATE INDEX IF NOT EXISTS idx_appointment_types_source_key ON appointment_types (source_key) WHERE source_key IS NOT NULL;
  END IF;
  IF to_regclass('healthcare_offerings') IS NOT NULL THEN
    UPDATE healthcare_offerings SET source_key = name WHERE source_pack IS NOT NULL AND source_key IS NULL;
    CREATE INDEX IF NOT EXISTS idx_healthcare_offerings_source_key ON healthcare_offerings (source_key) WHERE source_key IS NOT NULL;
  END IF;
END $$;
