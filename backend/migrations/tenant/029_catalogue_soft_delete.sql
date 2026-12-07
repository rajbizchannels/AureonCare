-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants): it runs inside each
-- practice schema with unqualified names. For production, paste the matching global migration instead.
-- Soft delete for appointment types, form templates, services and service categories (global migration 124).

DO $$
BEGIN
  EXECUTE $ddl$
-- Deleting an appointment type, form template, service or service category keeps the row and stamps
-- deleted_at. It also turns the row off (is_active = false), so every picker that lists active entries
-- leaves it out, while appointments, form submissions, invoices and claims that already use it keep
-- showing it by name.
ALTER TABLE IF EXISTS appointment_types ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE IF EXISTS appointment_type_config ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE IF EXISTS service_categories ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE IF EXISTS healthcare_offerings ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE IF EXISTS form_templates ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
-- A deleted appointment type keeps its name (appointments refer to their type by name), so the name
-- only has to be unique among the types that are not deleted. A new type may reuse a deleted name.
ALTER TABLE IF EXISTS appointment_types DROP CONSTRAINT IF EXISTS appointment_types_name_key;
DO $at$ BEGIN
  IF to_regclass('appointment_types') IS NOT NULL THEN
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS appointment_types_name_live_key ON appointment_types (name) WHERE deleted_at IS NULL';
  END IF;
END $at$;
$ddl$;
END $$;
