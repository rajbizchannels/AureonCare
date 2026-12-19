-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 152.
-- WhatsApp appointment buttons: when and where the patient confirmed or cancelled.
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS confirmed_at timestamptz;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS responded_via varchar(20);
