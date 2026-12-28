-- 160: billing emails and German e-invoicing (XRechnung 3.0 / EN 16931) for AureonCare's own
-- invoices to practices.
--
-- From 2025 every German business must be able to receive e-invoices, and from 2027/2028 B2B
-- invoices between German businesses must be issued as e-invoices: structured XML (XRechnung
-- or ZUGFeRD), not a PDF. A PDF stays as a readable copy. The XML needs structured seller and
-- buyer data, so the free-text address fields gain structured siblings here.
--
--   gl_settings         seller: street, postcode, city, country, VAT ID, contact, IBAN/BIC,
--                       small-business rule (§19 UStG), and the billing email switches
--   gl_tenant_billing   buyer: street, postcode, city, country, VAT ID, buyer reference
--                       (Leitweg-ID or order number), tax category override, e-invoice address
--   platform_invoices,  seller and buyer as they were at issue, and the tax category
--   platform_credit_notes
--   gl_email_log        every billing email sent, failed or skipped; one automatic email per
--                       document and stage

ALTER TABLE control.gl_settings
  ADD COLUMN IF NOT EXISTS company_street        varchar(200),
  ADD COLUMN IF NOT EXISTS company_postcode      varchar(20),
  ADD COLUMN IF NOT EXISTS company_city          varchar(100),
  ADD COLUMN IF NOT EXISTS company_country       varchar(2) NOT NULL DEFAULT 'DE',
  ADD COLUMN IF NOT EXISTS company_vat_id        varchar(32),
  ADD COLUMN IF NOT EXISTS company_registration  varchar(120),
  ADD COLUMN IF NOT EXISTS company_contact_name  varchar(120),
  ADD COLUMN IF NOT EXISTS company_phone         varchar(40),
  ADD COLUMN IF NOT EXISTS iban                  varchar(34),
  ADD COLUMN IF NOT EXISTS bic                   varchar(11),
  ADD COLUMN IF NOT EXISTS bank_name             varchar(120),
  ADD COLUMN IF NOT EXISTS small_business        boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS email_invoices        boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS email_credit_notes    boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS email_receipts        boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS email_reminders       boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS reminder_days_before  integer NOT NULL DEFAULT 3
                             CHECK (reminder_days_before BETWEEN 0 AND 30),
  ADD COLUMN IF NOT EXISTS email_bcc             varchar(255);

ALTER TABLE control.gl_tenant_billing
  ADD COLUMN IF NOT EXISTS street           varchar(200),
  ADD COLUMN IF NOT EXISTS postcode         varchar(20),
  ADD COLUMN IF NOT EXISTS city             varchar(100),
  ADD COLUMN IF NOT EXISTS country          varchar(2),
  ADD COLUMN IF NOT EXISTS vat_id           varchar(32),
  ADD COLUMN IF NOT EXISTS buyer_reference  varchar(120),
  ADD COLUMN IF NOT EXISTS tax_category     varchar(2)
                             CHECK (tax_category IS NULL OR tax_category IN ('S','Z','E','AE','K','O')),
  ADD COLUMN IF NOT EXISTS einvoice_email   varchar(255),
  ADD COLUMN IF NOT EXISTS no_billing_emails boolean NOT NULL DEFAULT false;

ALTER TABLE control.platform_invoices
  ADD COLUMN IF NOT EXISTS seller               jsonb,
  ADD COLUMN IF NOT EXISTS tax_category         varchar(2),
  ADD COLUMN IF NOT EXISTS tax_exemption_reason text;

ALTER TABLE control.platform_credit_notes
  ADD COLUMN IF NOT EXISTS seller               jsonb,
  ADD COLUMN IF NOT EXISTS bill_to              jsonb,
  ADD COLUMN IF NOT EXISTS tax_category         varchar(2),
  ADD COLUMN IF NOT EXISTS tax_exemption_reason text;

CREATE TABLE IF NOT EXISTS control.gl_email_log (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid,
  doc_type      varchar(16) NOT NULL CHECK (doc_type IN ('invoice','credit_note','payment','statement')),
  doc_id        uuid NOT NULL,
  stage         varchar(24) NOT NULL,   -- issued, reminder, overdue_1, overdue_14, receipt, resend
  recipient     varchar(255),
  subject       varchar(300),
  status        varchar(8) NOT NULL CHECK (status IN ('sent','failed','skipped')),
  detail        text,
  created_by_label varchar(255),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gl_email_log_doc ON control.gl_email_log (doc_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gl_email_log_tenant ON control.gl_email_log (tenant_id, created_at DESC);
-- One automatic email per document and stage (a resend from the console is its own stage).
CREATE UNIQUE INDEX IF NOT EXISTS uq_gl_email_log_auto
  ON control.gl_email_log (doc_id, stage) WHERE status = 'sent' AND stage <> 'resend';

DO $g$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON control.gl_email_log TO aureoncare_app;
  END IF;
END $g$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('160_billing_emails_einvoice.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
