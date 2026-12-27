-- 159: AureonCare Connect, the opt-in relay for installed (self-hosted) servers.
--
-- An installed server has no address the internet can reach, so services that call back
-- (WhatsApp messages, Zoom sign-in) cannot reach it. With Connect switched on, those calls
-- arrive at AureonCare's cloud, are encrypted at once to the installation's own key (X25519),
-- and wait until the installation collects them over a connection it opens itself. AureonCare
-- cannot read what waits; collected or after 7 days, it is deleted.
--
-- Cloud side:  control.connect_relays    one per licensed installation that switched Connect on
--              control.connect_events    encrypted deliveries waiting to be collected
--              control.connect_routes    which relay an external id belongs to (e.g. a WhatsApp number)
--              control.connect_sessions  one-time links for connecting a service from the cloud
-- Installed:   columns on control.selfhosted_installation for its own Connect settings.

CREATE TABLE IF NOT EXISTS control.connect_relays (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  licence_id       uuid REFERENCES control.selfhosted_licences(id),
  licence_number   text,
  installation_id  text,
  practice_name    text,
  public_key_pem   text NOT NULL,                 -- the installation's X25519 key; events are sealed to it
  token_hash       text NOT NULL UNIQUE,          -- sha256 of the installation's relay token
  services         text[] NOT NULL DEFAULT '{}',
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  terms_accepted_by text,                          -- who switched it on at the practice, and when
  terms_accepted_at timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  last_seen_at     timestamptz,
  disabled_at      timestamptz,
  disabled_reason  text
);
CREATE INDEX IF NOT EXISTS idx_connect_relays_licence ON control.connect_relays (licence_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS control.connect_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  relay_id    uuid NOT NULL REFERENCES control.connect_relays(id) ON DELETE CASCADE,
  kind        text NOT NULL,
  sealed      jsonb NOT NULL,                      -- {v, e, iv, ct, tag}: only the installation can open it
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL DEFAULT now() + interval '7 days'
);
CREATE INDEX IF NOT EXISTS idx_connect_events_relay ON control.connect_events (relay_id, created_at);
CREATE INDEX IF NOT EXISTS idx_connect_events_expiry ON control.connect_events (expires_at);

CREATE TABLE IF NOT EXISTS control.connect_routes (
  kind         text NOT NULL,                      -- 'whatsapp_number'
  external_id  text NOT NULL,
  relay_id     uuid NOT NULL REFERENCES control.connect_relays(id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, external_id)
);

CREATE TABLE IF NOT EXISTS control.connect_sessions (
  token_hash   text PRIMARY KEY,
  relay_id     uuid NOT NULL REFERENCES control.connect_relays(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('whatsapp','zoom')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL DEFAULT now() + interval '30 minutes',
  used_at      timestamptz
);

ALTER TABLE control.selfhosted_installation
  ADD COLUMN IF NOT EXISTS connect_relay_id     uuid,
  ADD COLUMN IF NOT EXISTS connect_token        text,     -- sealed (utils/secretBox)
  ADD COLUMN IF NOT EXISTS connect_private_key  text,     -- sealed
  ADD COLUMN IF NOT EXISTS connect_services     text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS connect_accepted_by  text,
  ADD COLUMN IF NOT EXISTS connect_accepted_at  timestamptz,
  ADD COLUMN IF NOT EXISTS connect_last_seen_at timestamptz,
  ADD COLUMN IF NOT EXISTS connect_last_error   text;

DO $g$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON control.connect_relays, control.connect_events,
      control.connect_routes, control.connect_sessions TO aureoncare_app;
  END IF;
END $g$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('159_connect_relay.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
