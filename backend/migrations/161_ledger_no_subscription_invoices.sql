-- 161: the "Never invoice this practice for its subscription" switch.
-- Migration 157 gained this column after it had first been applied in production, so databases that
-- ran the earlier copy of 157 lack it and the practice billing details and statements fail to load.
ALTER TABLE control.gl_tenant_billing ADD COLUMN IF NOT EXISTS no_subscription_invoices boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('161_ledger_no_subscription_invoices.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
