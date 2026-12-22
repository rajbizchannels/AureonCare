-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants): it runs inside each
-- practice schema with unqualified names. For production, paste the matching global migration instead.
-- Room for sealed integration secrets (global migration 122).
ALTER TABLE IF EXISTS backup_provider_settings ALTER COLUMN client_secret TYPE text;
ALTER TABLE IF EXISTS vendor_integration_settings ALTER COLUMN api_key TYPE text;
ALTER TABLE IF EXISTS vendor_integration_settings ALTER COLUMN api_secret TYPE text;
ALTER TABLE IF EXISTS vendor_integration_settings ALTER COLUMN client_secret TYPE text;
ALTER TABLE IF EXISTS vendor_integration_settings ALTER COLUMN password TYPE text;
