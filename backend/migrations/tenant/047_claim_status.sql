-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 145.
-- Claim status (X12 276/277): each answer from the payer, and the latest one on the claim.
CREATE TABLE IF NOT EXISTS claim_status_checks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id           uuid NOT NULL,
  category           varchar(20) NOT NULL CHECK (category IN ('received', 'accepted', 'pending', 'info_requested', 'paid', 'denied', 'finalized', 'rejected', 'not_found', 'error', 'incomplete')),
  category_code      varchar(6),
  status_code        varchar(10),
  status_text        text,
  billed_amount      numeric(12,2),
  paid_amount        numeric(12,2),
  check_number       varchar(60),
  check_date         date,
  payer_claim_number varchar(60),
  effective_date     date,
  message            text,
  trigger            varchar(10) NOT NULL DEFAULT 'manual' CHECK (trigger IN ('manual', 'nightly')),
  checked_by         uuid,
  checked_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_claim_status_checks_claim ON claim_status_checks(claim_id, checked_at DESC);
DO $$ BEGIN
  IF to_regclass('claims') IS NOT NULL THEN
    ALTER TABLE claims ADD COLUMN IF NOT EXISTS payer_status varchar(20);
    ALTER TABLE claims ADD COLUMN IF NOT EXISTS payer_status_text text;
    ALTER TABLE claims ADD COLUMN IF NOT EXISTS payer_status_at timestamptz;
    ALTER TABLE claims ADD COLUMN IF NOT EXISTS payer_claim_number varchar(60);
  END IF;
END $$;
