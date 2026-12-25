-- 157: AureonCare's own books — a double-entry general ledger for the platform.
--
-- Until now the platform kept control.billing_events: a single-entry list of Stripe payments,
-- refunds, prorations and adjustments. That reports cash, but cannot produce a trial balance,
-- a profit and loss or a balance sheet, and practices invoiced manually were never invoiced at
-- all. This adds:
--
--   gl_accounts           chart of accounts (seeded; operators can add accounts)
--   gl_periods            monthly periods; a closed period accepts no postings
--   gl_journal_entries    one row per posting, append-only; corrected by a reversing entry
--   gl_journal_lines      debit/credit lines; each entry must balance (checked at commit)
--   platform_invoices     invoices AureonCare issues to practices (manual billing), + lines
--   platform_payments     money received (bank transfer, cheque, card…), + allocations
--   platform_credit_notes credits against a practice's balance
--   gl_tenant_billing     per-practice billing details (name, email, address, tax)
--   gl_settings           company details, numbering, terms, tax defaults, auto-invoicing
--
-- Amounts are integer minor units (cents). Each entry is in one currency; reports are per
-- currency, never converted. Every posting carries (source, source_ref), unique, so a retried
-- or repeated post is a no-op rather than a double booking.

CREATE TABLE IF NOT EXISTS control.gl_accounts (
  code           varchar(16) PRIMARY KEY,
  name           varchar(120) NOT NULL,
  type           varchar(16) NOT NULL CHECK (type IN ('asset','liability','equity','revenue','expense')),
  subtype        varchar(32),
  description    text,
  is_system      boolean NOT NULL DEFAULT false,
  active         boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now()
);

INSERT INTO control.gl_accounts (code, name, type, subtype, description, is_system) VALUES
  ('1000','Bank','asset','cash','Money in AureonCare''s bank account(s).',true),
  ('1010','Stripe balance','asset','cash','Money Stripe has collected and not yet paid out to the bank.',true),
  ('1100','Accounts receivable','asset','receivable','What practices owe AureonCare. A negative balance for a practice is a credit in its favour.',true),
  ('1200','Prepaid expenses','asset','other',NULL,true),
  ('2000','Accounts payable','liability','payable','What AureonCare owes suppliers.',true),
  ('2100','Sales tax / VAT payable','liability','tax','Tax charged on invoices, owed to the tax authority.',true),
  ('2200','Deferred revenue','liability','deferred','Amounts invoiced for service not yet delivered.',true),
  ('3000','Owner''s equity','equity','capital',NULL,true),
  ('3900','Retained earnings','equity','retained','Profit and loss of earlier years.',true),
  ('4000','Subscription revenue','revenue','operating','Plan fees.',true),
  ('4010','Add-on revenue','revenue','operating','Extra providers, locations and storage.',true),
  ('4090','Other revenue','revenue','operating',NULL,true),
  ('4900','Discounts, credits and refunds','revenue','contra','Reduces revenue: credit notes, goodwill credits, refunds.',true),
  ('5000','Payment processing fees','expense','cost_of_sales','Stripe and bank fees.',true),
  ('5100','Bad debts','expense','operating','Invoices written off as uncollectable.',true),
  ('6000','Hosting and infrastructure','expense','operating',NULL,true),
  ('6100','Software and subscriptions','expense','operating',NULL,true),
  ('6900','General expenses','expense','operating',NULL,true)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS control.gl_periods (
  period_start   date PRIMARY KEY CHECK (extract(day FROM period_start) = 1),
  status         varchar(8) NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  closed_at      timestamptz,
  closed_by      uuid,
  reopened_at    timestamptz,
  reopened_by    uuid,
  note           text
);

CREATE SEQUENCE IF NOT EXISTS control.gl_entry_number_seq;

CREATE TABLE IF NOT EXISTS control.gl_journal_entries (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_number     bigint NOT NULL UNIQUE DEFAULT nextval('control.gl_entry_number_seq'),
  entry_date       date NOT NULL,
  currency         varchar(3) NOT NULL,
  memo             text NOT NULL,
  source           varchar(32) NOT NULL,
  source_ref       varchar(255) NOT NULL,
  tenant_id        uuid,
  reverses_entry_id uuid UNIQUE REFERENCES control.gl_journal_entries(id),
  created_by       uuid,
  created_by_label varchar(255),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, source_ref)
);
CREATE INDEX IF NOT EXISTS idx_gl_entries_date ON control.gl_journal_entries (entry_date);
CREATE INDEX IF NOT EXISTS idx_gl_entries_tenant ON control.gl_journal_entries (tenant_id, entry_date);

CREATE TABLE IF NOT EXISTS control.gl_journal_lines (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id       uuid NOT NULL REFERENCES control.gl_journal_entries(id),
  line_no        smallint NOT NULL,
  account_code   varchar(16) NOT NULL REFERENCES control.gl_accounts(code),
  debit_minor    bigint NOT NULL DEFAULT 0 CHECK (debit_minor >= 0),
  credit_minor   bigint NOT NULL DEFAULT 0 CHECK (credit_minor >= 0),
  tenant_id      uuid,
  description    text,
  CHECK ((debit_minor > 0) <> (credit_minor > 0)),
  UNIQUE (entry_id, line_no)
);
CREATE INDEX IF NOT EXISTS idx_gl_lines_account ON control.gl_journal_lines (account_code);
CREATE INDEX IF NOT EXISTS idx_gl_lines_tenant ON control.gl_journal_lines (tenant_id) WHERE tenant_id IS NOT NULL;

-- The books are append-only: a mistake is corrected by a reversing entry, never by editing.
CREATE OR REPLACE FUNCTION control.gl_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (% is not permitted); post a reversing entry instead', TG_TABLE_NAME, TG_OP;
END $$;
DROP TRIGGER IF EXISTS gl_entries_append_only ON control.gl_journal_entries;
CREATE TRIGGER gl_entries_append_only BEFORE UPDATE OR DELETE ON control.gl_journal_entries
  FOR EACH ROW EXECUTE FUNCTION control.gl_append_only();
DROP TRIGGER IF EXISTS gl_lines_append_only ON control.gl_journal_lines;
CREATE TRIGGER gl_lines_append_only BEFORE UPDATE OR DELETE ON control.gl_journal_lines
  FOR EACH ROW EXECUTE FUNCTION control.gl_append_only();

-- No posting into a closed month.
CREATE OR REPLACE FUNCTION control.gl_period_open() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM control.gl_periods
              WHERE period_start = date_trunc('month', NEW.entry_date)::date AND status = 'closed') THEN
    RAISE EXCEPTION 'The period % is closed; post into an open period', to_char(NEW.entry_date, 'YYYY-MM')
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS gl_entries_period_open ON control.gl_journal_entries;
CREATE TRIGGER gl_entries_period_open BEFORE INSERT ON control.gl_journal_entries
  FOR EACH ROW EXECUTE FUNCTION control.gl_period_open();

-- Every entry balances and has at least two lines. Checked at COMMIT, so the entry and its
-- lines can be written in one transaction in any order.
CREATE OR REPLACE FUNCTION control.gl_entry_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d bigint; c bigint; n int; eid uuid;
BEGIN
  IF TG_TABLE_NAME = 'gl_journal_lines' THEN eid := NEW.entry_id; ELSE eid := NEW.id; END IF;
  SELECT COALESCE(SUM(debit_minor),0), COALESCE(SUM(credit_minor),0), COUNT(*)
    INTO d, c, n FROM control.gl_journal_lines WHERE entry_id = eid;
  IF n < 2 OR d <> c OR d = 0 THEN
    RAISE EXCEPTION 'Journal entry % does not balance (debits %, credits %, % lines)', eid, d, c, n
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS gl_lines_balanced ON control.gl_journal_lines;
CREATE CONSTRAINT TRIGGER gl_lines_balanced AFTER INSERT ON control.gl_journal_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION control.gl_entry_balanced();
DROP TRIGGER IF EXISTS gl_entries_balanced ON control.gl_journal_entries;
CREATE CONSTRAINT TRIGGER gl_entries_balanced AFTER INSERT ON control.gl_journal_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION control.gl_entry_balanced();

-- ── Settings ────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS control.gl_settings (
  id                   boolean PRIMARY KEY DEFAULT true CHECK (id),
  company_name         varchar(200) NOT NULL DEFAULT 'AureonCare',
  company_address      text,
  company_tax_id       varchar(64),
  company_email        varchar(255),
  bank_details         text,
  invoice_prefix       varchar(16) NOT NULL DEFAULT 'AC',
  credit_note_prefix   varchar(16) NOT NULL DEFAULT 'CN',
  payment_terms_days   integer NOT NULL DEFAULT 14 CHECK (payment_terms_days BETWEEN 0 AND 120),
  tax_label            varchar(32) NOT NULL DEFAULT 'VAT',
  default_tax_rate     numeric(6,3) NOT NULL DEFAULT 0 CHECK (default_tax_rate >= 0 AND default_tax_rate < 100),
  auto_invoice         boolean NOT NULL DEFAULT false,
  invoice_footer       text,
  updated_at           timestamptz NOT NULL DEFAULT now(),
  updated_by           uuid
);
INSERT INTO control.gl_settings (id) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS control.gl_tenant_billing (
  tenant_id            uuid PRIMARY KEY,
  billing_name         varchar(200),
  billing_email        varchar(255),
  billing_address      text,
  tax_id               varchar(64),
  tax_rate             numeric(6,3) CHECK (tax_rate IS NULL OR (tax_rate >= 0 AND tax_rate < 100)),
  tax_note             varchar(200),
  payment_terms_days   integer CHECK (payment_terms_days IS NULL OR payment_terms_days BETWEEN 0 AND 120),
  -- Never invoice this practice for its subscription (e.g. AureonCare's own or a partner practice).
  no_subscription_invoices boolean NOT NULL DEFAULT false,
  updated_at           timestamptz NOT NULL DEFAULT now(),
  updated_by           uuid
);
ALTER TABLE control.gl_tenant_billing ADD COLUMN IF NOT EXISTS no_subscription_invoices boolean NOT NULL DEFAULT false;

-- ── Invoices ────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS control.gl_document_counters (
  kind     varchar(16) NOT NULL,
  year     integer NOT NULL,
  last_no  integer NOT NULL DEFAULT 0,
  PRIMARY KEY (kind, year)
);

CREATE TABLE IF NOT EXISTS control.platform_invoices (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number     varchar(40) NOT NULL UNIQUE,
  tenant_id          uuid NOT NULL,
  practice_id        uuid,
  issue_date         date NOT NULL,
  due_date           date NOT NULL,
  period_start       date,
  period_end         date,
  currency           varchar(3) NOT NULL,
  subtotal_minor     bigint NOT NULL,
  tax_rate           numeric(6,3) NOT NULL DEFAULT 0,
  tax_label          varchar(32),
  tax_minor          bigint NOT NULL DEFAULT 0,
  total_minor        bigint NOT NULL,
  paid_minor         bigint NOT NULL DEFAULT 0,
  credited_minor     bigint NOT NULL DEFAULT 0,
  written_off_minor  bigint NOT NULL DEFAULT 0,
  status             varchar(16) NOT NULL DEFAULT 'open'
                       CHECK (status IN ('open','partially_paid','paid','void','written_off')),
  kind               varchar(16) NOT NULL DEFAULT 'manual' CHECK (kind IN ('subscription','manual')),
  bill_to            jsonb,
  notes              text,
  void_reason        text,
  voided_at          timestamptz,
  voided_by          uuid,
  created_by         uuid,
  created_by_label   varchar(255),
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_platform_invoices_tenant ON control.platform_invoices (tenant_id, issue_date DESC);
-- One subscription invoice per practice per period (a voided one can be re-issued).
CREATE UNIQUE INDEX IF NOT EXISTS uq_platform_invoices_period
  ON control.platform_invoices (tenant_id, period_start) WHERE kind = 'subscription' AND status <> 'void';

CREATE TABLE IF NOT EXISTS control.platform_invoice_lines (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id       uuid NOT NULL REFERENCES control.platform_invoices(id),
  line_no          smallint NOT NULL,
  description      text NOT NULL,
  quantity         numeric(10,3) NOT NULL DEFAULT 1,
  unit_minor       bigint NOT NULL,
  amount_minor     bigint NOT NULL,
  account_code     varchar(16) NOT NULL REFERENCES control.gl_accounts(code),
  UNIQUE (invoice_id, line_no)
);

-- ── Payments ────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS control.platform_payments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL,
  received_on      date NOT NULL,
  amount_minor     bigint NOT NULL CHECK (amount_minor > 0),
  currency         varchar(3) NOT NULL,
  method           varchar(16) NOT NULL CHECK (method IN ('bank_transfer','card','direct_debit','cheque','cash','other')),
  deposit_account  varchar(16) NOT NULL DEFAULT '1000' REFERENCES control.gl_accounts(code),
  reference        varchar(255),
  note             text,
  status           varchar(8) NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','void')),
  void_reason      text,
  voided_at        timestamptz,
  voided_by        uuid,
  created_by       uuid,
  created_by_label varchar(255),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_platform_payments_tenant ON control.platform_payments (tenant_id, received_on DESC);

CREATE TABLE IF NOT EXISTS control.platform_payment_allocations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id    uuid REFERENCES control.platform_payments(id),
  credit_note_id uuid,
  invoice_id    uuid NOT NULL REFERENCES control.platform_invoices(id),
  amount_minor  bigint NOT NULL CHECK (amount_minor > 0),
  created_at    timestamptz NOT NULL DEFAULT now(),
  reversed_at   timestamptz
);
CREATE INDEX IF NOT EXISTS idx_platform_alloc_invoice ON control.platform_payment_allocations (invoice_id);

-- ── Credit notes ────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS control.platform_credit_notes (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  credit_note_number varchar(40) NOT NULL UNIQUE,
  tenant_id        uuid NOT NULL,
  invoice_id       uuid REFERENCES control.platform_invoices(id),
  issue_date       date NOT NULL,
  currency         varchar(3) NOT NULL,
  subtotal_minor   bigint NOT NULL CHECK (subtotal_minor > 0),
  tax_rate         numeric(6,3) NOT NULL DEFAULT 0,
  tax_minor        bigint NOT NULL DEFAULT 0,
  total_minor      bigint NOT NULL,
  reason           text NOT NULL,
  created_by       uuid,
  created_by_label varchar(255),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_platform_credit_notes_tenant ON control.platform_credit_notes (tenant_id, issue_date DESC);

DO $g$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
    GRANT SELECT, INSERT, UPDATE ON control.gl_accounts, control.gl_periods, control.gl_settings,
      control.gl_tenant_billing, control.gl_document_counters, control.platform_invoices,
      control.platform_invoice_lines, control.platform_payments, control.platform_payment_allocations,
      control.platform_credit_notes TO aureoncare_app;
    GRANT SELECT, INSERT ON control.gl_journal_entries, control.gl_journal_lines TO aureoncare_app;
    GRANT USAGE, SELECT ON SEQUENCE control.gl_entry_number_seq TO aureoncare_app;
  END IF;
END $g$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('157_platform_ledger.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
