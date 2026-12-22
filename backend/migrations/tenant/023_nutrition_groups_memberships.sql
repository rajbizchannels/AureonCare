-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants): it runs inside each
-- practice schema with unqualified names. For production, paste the matching global migration instead.
-- Meal plans, group sessions, patient memberships. Global migration 113 does the same everywhere and
-- adds the shared food catalogue (public.food_items).

DO $$
BEGIN
  IF to_regclass('patients') IS NULL OR to_regclass('appointment_types') IS NULL OR to_regclass('billing_invoices') IS NULL OR to_regclass('billing_payments') IS NULL THEN
    RAISE NOTICE '023_nutrition_groups_memberships: schema % lacks prerequisite tables, skipped', current_schema();
    RETURN;
  END IF;
  EXECUTE $ddl$
-- 1. Meal plans. Foods come from the shared catalogue (public.food_items) or the practice's own
--    list (practice_foods); a plan line keeps a snapshot of the nutrients for its quantity, so a
--    plan does not change when a food is edited later.
CREATE TABLE IF NOT EXISTS practice_foods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(160) NOT NULL,
  brand varchar(120),
  category varchar(60),
  kcal numeric(7,1), protein_g numeric(6,2), carbs_g numeric(6,2), sugar_g numeric(6,2), fibre_g numeric(6,2), fat_g numeric(6,2), sat_fat_g numeric(6,2), sodium_mg numeric(8,1),
  default_serving_g numeric(7,1),
  serving_label varchar(60),
  allergens text[] NOT NULL DEFAULT '{}',
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_practice_foods_name ON practice_foods (lower(name)) WHERE is_active;
CREATE TABLE IF NOT EXISTS meal_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  title varchar(160) NOT NULL,
  goal text,
  status varchar(10) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  start_date date,
  end_date date,
  days smallint NOT NULL DEFAULT 7 CHECK (days BETWEEN 1 AND 14),
  target_kcal numeric(7,1),
  target_protein_g numeric(6,1),
  target_carbs_g numeric(6,1),
  target_fat_g numeric(6,1),
  shared_with_patient boolean NOT NULL DEFAULT false,
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_meal_plans_patient ON meal_plans (patient_id, status);
CREATE TABLE IF NOT EXISTS meal_plan_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES meal_plans(id) ON DELETE CASCADE,
  day_number smallint NOT NULL DEFAULT 0 CHECK (day_number BETWEEN 0 AND 14),
  meal varchar(20) NOT NULL CHECK (meal IN ('breakfast', 'morning_snack', 'lunch', 'afternoon_snack', 'dinner', 'evening_snack')),
  food_source varchar(10) NOT NULL CHECK (food_source IN ('catalogue', 'practice', 'free')),
  food_id uuid,
  name varchar(160) NOT NULL,
  quantity_g numeric(8,1) NOT NULL CHECK (quantity_g > 0 AND quantity_g <= 5000),
  serving_note varchar(80),
  kcal numeric(7,1), protein_g numeric(6,2), carbs_g numeric(6,2), sugar_g numeric(6,2), fibre_g numeric(6,2), fat_g numeric(6,2), sat_fat_g numeric(6,2), sodium_mg numeric(8,1),
  notes text,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_meal_plan_items_plan ON meal_plan_items (plan_id, day_number, meal, sort_order);

-- 2. Group sessions: a session with a capacity and a roster; each booked attendee also has an
--    ordinary appointment (group_session_id), so reminders, the portal and invoices work as usual.
ALTER TABLE appointment_types ADD COLUMN IF NOT EXISTS max_participants integer CHECK (max_participants IS NULL OR max_participants BETWEEN 1 AND 500);
ALTER TABLE appointment_types ADD COLUMN IF NOT EXISTS allow_waitlist boolean NOT NULL DEFAULT true;
CREATE TABLE IF NOT EXISTS group_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title varchar(160) NOT NULL,
  appointment_type varchar(100),
  provider_id uuid,
  location_id uuid,
  offering_id uuid,
  start_time timestamp NOT NULL,
  end_time timestamp NOT NULL,
  capacity integer NOT NULL CHECK (capacity BETWEEN 1 AND 500),
  allow_waitlist boolean NOT NULL DEFAULT true,
  bookable_online boolean NOT NULL DEFAULT false,
  status varchar(10) NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'cancelled', 'completed')),
  notes text,
  series_id uuid,
  series_index integer,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancellation_reason text,
  CHECK (end_time > start_time)
);
CREATE INDEX IF NOT EXISTS idx_group_sessions_time ON group_sessions (start_time) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS idx_group_sessions_provider ON group_sessions (provider_id, start_time) WHERE status = 'scheduled';
CREATE TABLE IF NOT EXISTS group_session_attendees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES group_sessions(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  status varchar(12) NOT NULL CHECK (status IN ('booked', 'waitlisted', 'attended', 'no_show', 'cancelled')),
  waitlist_position integer,
  appointment_id uuid,
  booked_via varchar(10) NOT NULL DEFAULT 'staff',
  booked_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  UNIQUE (session_id, patient_id)
);
CREATE INDEX IF NOT EXISTS idx_group_attendees_patient ON group_session_attendees (patient_id);
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS group_session_id uuid;
CREATE INDEX IF NOT EXISTS idx_appointments_group ON appointments (group_session_id) WHERE group_session_id IS NOT NULL;

-- 3. Patient memberships: recurring plans billed by invoice each period, or by card through the
--    practice's own Stripe account (Stripe Connect subscription).
CREATE TABLE IF NOT EXISTS membership_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(120) NOT NULL,
  description text,
  price numeric(12,2) NOT NULL CHECK (price >= 0),
  billing_interval varchar(10) NOT NULL DEFAULT 'month' CHECK (billing_interval IN ('month', 'quarter', 'year')),
  included_sessions integer CHECK (included_sessions IS NULL OR included_sessions >= 0),
  included_offering_ids uuid[] NOT NULL DEFAULT '{}',
  discount_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount_percent BETWEEN 0 AND 100),
  signup_fee numeric(12,2) NOT NULL DEFAULT 0 CHECK (signup_fee >= 0),
  min_term_periods integer NOT NULL DEFAULT 1 CHECK (min_term_periods BETWEEN 1 AND 36),
  available_online boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS patient_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL REFERENCES membership_plans(id),
  status varchar(16) NOT NULL DEFAULT 'active' CHECK (status IN ('pending_payment', 'active', 'past_due', 'cancelled', 'ended')),
  billing_method varchar(8) NOT NULL DEFAULT 'invoice' CHECK (billing_method IN ('invoice', 'card')),
  price numeric(12,2) NOT NULL,
  billing_interval varchar(10) NOT NULL,
  included_sessions integer,
  start_date date NOT NULL,
  current_period_start date,
  current_period_end date,
  sessions_used integer NOT NULL DEFAULT 0,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  cancelled_at timestamptz,
  ended_at timestamptz,
  stripe_subscription_id varchar(255),
  stripe_customer_id varchar(255),
  checkout_session_id varchar(255),
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_patient_memberships_patient ON patient_memberships (patient_id, status);
CREATE INDEX IF NOT EXISTS idx_patient_memberships_due ON patient_memberships (current_period_end) WHERE status IN ('active', 'past_due');
CREATE UNIQUE INDEX IF NOT EXISTS patient_memberships_stripe_sub ON patient_memberships (stripe_subscription_id) WHERE stripe_subscription_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS membership_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  membership_id uuid NOT NULL REFERENCES patient_memberships(id) ON DELETE CASCADE,
  appointment_id uuid UNIQUE,
  period_start date NOT NULL,
  used_at timestamptz NOT NULL DEFAULT now(),
  note text
);
ALTER TABLE billing_invoices ADD COLUMN IF NOT EXISTS membership_id uuid;
ALTER TABLE billing_invoices ADD COLUMN IF NOT EXISTS membership_period_start date;
CREATE UNIQUE INDEX IF NOT EXISTS billing_invoices_membership_period ON billing_invoices (membership_id, membership_period_start) WHERE membership_id IS NOT NULL;
ALTER TABLE billing_payments ADD COLUMN IF NOT EXISTS stripe_invoice_id varchar(255);
CREATE UNIQUE INDEX IF NOT EXISTS billing_payments_stripe_invoice ON billing_payments (stripe_invoice_id) WHERE stripe_invoice_id IS NOT NULL;
$ddl$;
END $$;
