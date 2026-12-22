-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 141.
-- European e-prescribing: patient national health number, product code, network reference.
ALTER TABLE patients ADD COLUMN IF NOT EXISTS national_health_id varchar(30);
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS national_product_code varchar(30);
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS erx_network varchar(60);
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS erx_reference text;
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS erx_access_code text;
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS erx_simulated boolean NOT NULL DEFAULT false;
