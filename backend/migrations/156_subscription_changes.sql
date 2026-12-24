-- 156: plan changes a practice makes from Settings → Subscription Plan.
--
-- Billing changes from the next billing period (no prorated charge). An upgrade unlocks the
-- new plan's features at once; a downgrade waits until that next period, so the practice keeps
-- what it has paid for. Each request is one row here, which the platform console shows in the
-- tenant's Subscription panel; the daily job applies scheduled downgrades when they fall due.

CREATE TABLE IF NOT EXISTS control.subscription_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  practice_id uuid,
  from_plan_id integer,
  from_plan_name text,
  to_plan_id integer NOT NULL,
  to_plan_name text,
  direction text NOT NULL CHECK (direction IN ('upgrade', 'downgrade', 'switch')),
  requested_by_user_id uuid,
  requested_by_email text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  access_from timestamptz NOT NULL,
  billing_from timestamptz NOT NULL,
  billed_via text NOT NULL DEFAULT 'none' CHECK (billed_via IN ('stripe', 'manual', 'none')),
  from_price numeric(10,2),
  to_price numeric(10,2),
  currency text,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'applied', 'cancelled')),
  applied_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by text,
  note text
);
CREATE INDEX IF NOT EXISTS subscription_changes_tenant_idx ON control.subscription_changes (tenant_id, requested_at DESC);
CREATE INDEX IF NOT EXISTS subscription_changes_due_idx ON control.subscription_changes (access_from) WHERE status = 'scheduled';
-- At most one change waiting per practice.
CREATE UNIQUE INDEX IF NOT EXISTS subscription_changes_one_scheduled ON control.subscription_changes (tenant_id) WHERE status = 'scheduled';

DO $g$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
    GRANT SELECT, INSERT, UPDATE ON control.subscription_changes TO aureoncare_app;
  END IF;
END $g$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('156_subscription_changes.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
