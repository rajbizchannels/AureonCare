-- 158: Self-hosted licences.
--
-- AureonCare (the cloud platform) issues signed licences for practices that run AureonCare on
-- their own computer. A licence is a small signed text (Ed25519): the installed server checks the
-- signature with AureonCare's public key, so it works without an internet connection.
--
-- Cloud side:  control.licence_signing_keys  the signing key pair (private key encrypted at rest)
--              control.selfhosted_licences   every licence issued, for the platform console
-- Installed:   control.selfhosted_installation  the one row an installed server keeps: its
--              licence and identity. Empty (and unused) in the cloud.

CREATE TABLE IF NOT EXISTS control.licence_signing_keys (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  algorithm        text NOT NULL DEFAULT 'ed25519' CHECK (algorithm = 'ed25519'),
  public_key_pem   text NOT NULL,
  private_key_enc  jsonb NOT NULL,          -- {ciphertext, iv, tag, keyVersion} (utils/messageCrypto)
  active           boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  retired_at       timestamptz
);
-- Only one key signs at a time.
CREATE UNIQUE INDEX IF NOT EXISTS licence_signing_keys_one_active ON control.licence_signing_keys (active) WHERE active;

CREATE TABLE IF NOT EXISTS control.selfhosted_licences (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  licence_number   text NOT NULL UNIQUE,     -- e.g. LIC-2026-0001, printed on the licence
  licensee         text NOT NULL,            -- the practice's legal or trading name
  contact_email    text,
  country          text,
  plan_name        text NOT NULL DEFAULT 'onprem',
  max_providers    integer NOT NULL DEFAULT -1 CHECK (max_providers = -1 OR max_providers > 0),
  max_locations    integer NOT NULL DEFAULT -1 CHECK (max_locations = -1 OR max_locations > 0),
  valid_from       date NOT NULL DEFAULT CURRENT_DATE,
  valid_until      date NOT NULL,
  notes            text,
  tenant_id        uuid,                     -- optional: the ledger customer it is billed to
  signing_key_id   uuid NOT NULL REFERENCES control.licence_signing_keys(id),
  licence_text     text NOT NULL,
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  revoked_at       timestamptz,
  revoked_by       uuid,
  revoke_reason    text,
  issued_by        uuid,
  issued_by_label  text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_until >= valid_from)
);
CREATE INDEX IF NOT EXISTS idx_selfhosted_licences_created ON control.selfhosted_licences (created_at DESC);

CREATE TABLE IF NOT EXISTS control.selfhosted_installation (
  id               boolean PRIMARY KEY DEFAULT true CHECK (id),   -- a single row
  installation_id  uuid NOT NULL DEFAULT gen_random_uuid(),
  licence_text     text,
  licence_number   text,
  licence_updated_at timestamptz,
  installed_at     timestamptz NOT NULL DEFAULT now()
);

DO $g$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
    GRANT SELECT, INSERT, UPDATE ON control.licence_signing_keys, control.selfhosted_licences,
      control.selfhosted_installation TO aureoncare_app;
  END IF;
END $g$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('158_selfhosted_licences.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
