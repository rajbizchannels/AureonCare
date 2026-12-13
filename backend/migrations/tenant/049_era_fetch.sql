-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 148.
-- ERA auto-fetch: each remittance file seen in the clearinghouse mailbox, one row per (source, file_name).
CREATE TABLE IF NOT EXISTS era_fetches (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source       varchar(20) NOT NULL CHECK (source IN ('optum', 'availity', 'ssi_group')),
  file_name    varchar(255) NOT NULL,
  status       varchar(10) NOT NULL CHECK (status IN ('imported', 'duplicate', 'skipped', 'failed')),
  era_number   varchar(30),
  payer_name   varchar(120),
  check_number varchar(60),
  total_amount numeric(12,2),
  postings     integer NOT NULL DEFAULT 0,
  unmatched    integer NOT NULL DEFAULT 0,
  message      text,
  trigger      varchar(10) NOT NULL DEFAULT 'manual' CHECK (trigger IN ('manual', 'nightly')),
  fetched_by   uuid,
  fetched_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, file_name)
);
CREATE INDEX IF NOT EXISTS idx_era_fetches_at ON era_fetches(fetched_at DESC);
