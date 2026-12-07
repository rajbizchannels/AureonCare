-- Migration 123: new practices could not be created ("permission denied for table messages").
--
-- control.provision_schema runs as the owner (SECURITY DEFINER, migration 073), so a new practice's tables
-- belong to the owner. The app role then tried to add the secure-messaging trigger to <schema>.messages
-- itself (services/tenantProvisioning.js), and only a table's owner may create a trigger on it, so every
-- self-serve sign-up failed. This adds control.attach_tenant_triggers(schema), run as the owner like
-- provision_schema, which the app calls instead; and adds the trigger to any practice that is missing it.
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.

SET search_path TO public;

CREATE OR REPLACE FUNCTION control.attach_tenant_triggers(p_schema text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = control, public, pg_temp AS $f$
BEGIN
  IF p_schema !~ '^(tenant_[0-9a-f]{32}|tenant_[a-z0-9_]+|template)$' THEN
    RAISE EXCEPTION 'refusing to attach triggers to schema %', p_schema;
  END IF;
  -- Secure messages keep their thread's last-message time and count (migration 111).
  IF to_regclass(format('%I.messages', p_schema)) IS NOT NULL AND to_regprocedure('public.touch_message_thread()') IS NOT NULL THEN
    EXECUTE format('DROP TRIGGER IF EXISTS trg_touch_message_thread ON %I.messages', p_schema);
    EXECUTE format('CREATE TRIGGER trg_touch_message_thread AFTER INSERT ON %I.messages FOR EACH ROW EXECUTE FUNCTION public.touch_message_thread()', p_schema);
  END IF;
END
$f$;

REVOKE ALL ON FUNCTION control.attach_tenant_triggers(text) FROM PUBLIC;
DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION control.attach_tenant_triggers(text) TO aureoncare_app';
  END IF;
END $g$;

-- Any practice (and the template) without the trigger gets it.
DO $fix$
DECLARE s text; n int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants LOOP
    IF to_regclass(format('%I.messages', s)) IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace ns ON ns.oid = c.relnamespace
          WHERE t.tgname = 'trg_touch_message_thread' AND ns.nspname = s) THEN
      PERFORM control.attach_tenant_triggers(s);
      n := n + 1;
    END IF;
  END LOOP;
  RAISE NOTICE '123 tenant triggers: added to % schema(s)', n;
END $fix$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('123_tenant_trigger_provisioning.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
