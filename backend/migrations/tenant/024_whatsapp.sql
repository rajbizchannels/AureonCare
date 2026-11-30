-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants): it runs inside each
-- practice schema with unqualified names. For production, paste the matching global migration instead.
-- WhatsApp contacts and delivery events (notify-only). Global migration 115 does the same everywhere
-- and adds public.practice_whatsapp (each practice's own connected number).

DO $$
BEGIN
  IF to_regclass('patients') IS NULL THEN
    RAISE NOTICE '024_whatsapp: schema % lacks prerequisite tables, skipped', current_schema();
    RETURN;
  END IF;
  EXECUTE $ddl$
-- Who may be notified on WhatsApp, and proof they asked for it. A contact is VERIFIED when the person
-- sent "VERIFY <code>" from that phone to the practice's number (which is also their opt-in);
-- STOP sets opted_out_at. No message content is ever stored here.
CREATE TABLE IF NOT EXISTS whatsapp_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_kind varchar(10) NOT NULL CHECK (person_kind IN ('user', 'patient')),
  person_id uuid NOT NULL,
  phone_e164 varchar(20),
  verify_code_hash varchar(64),
  verify_expires_at timestamptz,
  verify_attempts smallint NOT NULL DEFAULT 0,
  verified_at timestamptz,
  opted_in_at timestamptz,
  opted_out_at timestamptz,
  last_inbound_at timestamptz,
  notify_messages boolean NOT NULL DEFAULT true,
  -- The risk notice a patient accepted before verifying (which version, when).
  notice_version varchar(20),
  notice_accepted_at timestamptz,
  last_notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (person_kind, person_id)
);
CREATE INDEX IF NOT EXISTS idx_whatsapp_contacts_phone ON whatsapp_contacts (phone_e164) WHERE phone_e164 IS NOT NULL;
ALTER TABLE whatsapp_contacts ADD COLUMN IF NOT EXISTS notice_version varchar(20);
ALTER TABLE whatsapp_contacts ADD COLUMN IF NOT EXISTS notice_accepted_at timestamptz;
-- Delivery log: ids and statuses only.
CREATE TABLE IF NOT EXISTS whatsapp_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wa_message_id varchar(128) UNIQUE,
  direction varchar(3) NOT NULL CHECK (direction IN ('in', 'out')),
  kind varchar(30) NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'sent',
  contact_id uuid REFERENCES whatsapp_contacts(id) ON DELETE SET NULL,
  thread_id uuid,
  peer_hash varchar(64),
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_whatsapp_events_created ON whatsapp_events (created_at DESC);
ALTER TABLE whatsapp_events ADD COLUMN IF NOT EXISTS peer_hash varchar(64);
CREATE INDEX IF NOT EXISTS idx_whatsapp_events_peer ON whatsapp_events (peer_hash, kind, created_at DESC) WHERE peer_hash IS NOT NULL;
$ddl$;
END $$;
