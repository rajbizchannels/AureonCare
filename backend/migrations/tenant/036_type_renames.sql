-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 132.
-- Appointment types remember the names they had before a rename, so older appointments still match.
ALTER TABLE IF EXISTS appointment_types ADD COLUMN IF NOT EXISTS previous_names text[] NOT NULL DEFAULT '{}';
