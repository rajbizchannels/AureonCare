-- 147: two-factor authentication is mandatory for new practices.
-- New practices are created with require_mfa on (tenantProvisioning sets it explicitly; this default
-- covers any other insert). Existing practices are not changed: an administrator switches it on in
-- Settings -> Team access, and from then on it cannot be switched off. Staff without 2FA set it up
-- while signing in. Safe to re-run.
ALTER TABLE public.practices ALTER COLUMN require_mfa SET DEFAULT true;

INSERT INTO public.schema_migrations (filename, executed) VALUES ('147_mandatory_mfa.sql', TRUE) ON CONFLICT DO NOTHING;
