-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 138.
ALTER TABLE IF EXISTS practice_foods ADD COLUMN IF NOT EXISTS gtin varchar(14);
CREATE UNIQUE INDEX IF NOT EXISTS practice_foods_gtin_uq ON practice_foods (gtin) WHERE gtin IS NOT NULL;
