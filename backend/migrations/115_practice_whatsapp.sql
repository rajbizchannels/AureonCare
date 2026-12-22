-- Migration 115: WhatsApp per practice (notify-only).
--
-- Each practice connects its OWN WhatsApp Business number (public.practice_whatsapp: the Meta
-- phone number id, WhatsApp Business Account id, and the access token encrypted with the app's
-- message key). Every practice schema and the template gain whatsapp_contacts (verified,
-- opted-in phones of patients and staff) and whatsapp_events (delivery ids and statuses — never
-- message content). In notify-only mode WhatsApp carries only "you have a new secure message"
-- alerts; the conversation itself stays in AureonCare.
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run. The tenant runner's
-- equivalent is tenant/024_whatsapp.sql.

SET search_path TO public;

CREATE TABLE IF NOT EXISTS public.practice_whatsapp (
  practice_id uuid PRIMARY KEY REFERENCES public.practices(id) ON DELETE CASCADE,
  phone_number_id varchar(40) NOT NULL UNIQUE,
  waba_id varchar(40),
  display_phone_number varchar(40),
  verified_name varchar(160),
  token_ciphertext text NOT NULL,
  token_iv text NOT NULL,
  token_tag text NOT NULL,
  token_key_version smallint NOT NULL DEFAULT 1,
  mode varchar(12) NOT NULL DEFAULT 'notify_only' CHECK (mode IN ('notify_only', 'off')),
  template_name varchar(120),
  template_language varchar(12),
  connected_via varchar(16) NOT NULL DEFAULT 'manual',
  connected_by uuid,
  connected_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  -- A practice using its OWN Meta app (not AureonCare's): that app signs its webhook deliveries
  -- with its own secret (stored encrypted), and Meta's subscription check uses this practice's
  -- own verify token.
  app_secret_ciphertext text,
  app_secret_iv text,
  app_secret_tag text,
  webhook_verify_token varchar(64),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.practice_whatsapp ADD COLUMN IF NOT EXISTS app_secret_ciphertext text;
ALTER TABLE public.practice_whatsapp ADD COLUMN IF NOT EXISTS app_secret_iv text;
ALTER TABLE public.practice_whatsapp ADD COLUMN IF NOT EXISTS app_secret_tag text;
ALTER TABLE public.practice_whatsapp ADD COLUMN IF NOT EXISTS webhook_verify_token varchar(64);
DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.practice_whatsapp TO aureoncare_app;
  END IF;
END $g$;

INSERT INTO control.tenant_tables (table_name, sort_order) VALUES
  ('whatsapp_contacts', 620),
  ('whatsapp_events', 621)
ON CONFLICT (table_name) DO NOTHING;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.patients', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format('SET search_path TO %I, public', s);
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
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I.whatsapp_contacts, %I.whatsapp_events TO aureoncare_app', s, s);
    END IF;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (24, %L) ON CONFLICT (version) DO NOTHING', s, '024_whatsapp.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '115 WhatsApp: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('115_practice_whatsapp.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
