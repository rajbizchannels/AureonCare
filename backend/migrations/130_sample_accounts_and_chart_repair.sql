-- Migration 130: sample accounts are flagged; patient charts created in the wrong practice are repaired.
--
-- 1. public.users.is_sample marks the accounts that come with a trial's sample data: one account per sample
--    patient (same id as the chart, no password, so nobody can sign in as it) and a sample clinician who
--    holds the sample appointments. Flagged accounts never take a staff or provider seat
--    (middleware/planEnforcement.js) and "Remove sample data" deletes them (services/sampleData.js).
--
-- 2. Until this release, adding a patient under Admin > Users wrote the patient's chart through the shared
--    connection instead of the practice's own schema. In a new practice the chart therefore landed in
--    another practice's schema (tenant_default in production), or nowhere, and the patient could not sign
--    in to their own practice's portal. For every patient account whose own practice has no chart with
--    the account's id, this creates that chart from the account (name, date of birth, gender, contact,
--    address), with the portal switched on when the account has a password. A copy of the chart in ANOTHER practice is then deleted, but only when the person is not a
--    member of that practice and nothing in that practice refers to the chart (every foreign key to its
--    patients table is checked). Anything it keeps is listed in the notice.
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.

SET search_path TO public;

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS is_sample boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS users_is_sample ON public.users (practice_id) WHERE is_sample;

DO $fix$
DECLARE
  u record; home text; other text; mrn_n int; created int := 0; removed int := 0; kept text := '';
  fk record; refd boolean;
BEGIN
  FOR u IN
    SELECT us.*, t.schema_name AS home_schema
      FROM public.users us JOIN control.tenants t ON t.practice_id::text = us.practice_id::text
     WHERE us.role = 'patient'
  LOOP
    home := u.home_schema;
    IF to_regclass(format('%I.patients', home)) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I.patients WHERE id = $1)', home) INTO refd USING u.id;
    IF refd THEN CONTINUE; END IF;
    -- A chart with this email under another id is the practice's own record of this person: leave it alone.
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I.patients WHERE lower(email) = lower($1))', home) INTO refd USING u.email;
    IF refd THEN kept := kept || format(' [%s: chart with same email, other id]', home); CONTINUE; END IF;

    EXECUTE format($q$SELECT COALESCE(MAX(CAST(SUBSTRING(mrn FROM 5) AS integer)), 1000) + 1 FROM %I.patients WHERE mrn ~ '^MRN-[0-9]+$'$q$, home) INTO mrn_n;
    EXECUTE format($q$INSERT INTO %I.patients (id, first_name, last_name, mrn, date_of_birth, gender, email, phone, address, city, state, zip, status, portal_enabled, created_at, updated_at)
                      VALUES ($1, $2, $3, $4, COALESCE($5, DATE '1990-01-01'), $6, $7, $8, $9, $10, $11, $12, 'active', $13, now(), now())$q$, home)
      USING u.id, COALESCE(u.first_name, ''), COALESCE(u.last_name, ''), 'MRN-' || mrn_n, u.date_of_birth, u.gender, u.email, u.phone,
            u.address, u.city, u.state, u.zip, u.password_hash IS NOT NULL;
    created := created + 1;

    -- Copies of this chart in practices the person does not belong to.
    FOR other IN
      SELECT t.schema_name FROM control.tenants t
       WHERE t.schema_name <> home
         AND NOT EXISTS (SELECT 1 FROM public.memberships m WHERE m.user_id = u.id AND m.practice_id::text = t.practice_id::text)
    LOOP
      IF to_regclass(format('%I.patients', other)) IS NULL THEN CONTINUE; END IF;
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I.patients WHERE id = $1)', other) INTO refd USING u.id;
      IF NOT refd THEN CONTINUE; END IF;
      refd := false;
      FOR fk IN
        SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
          FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
         WHERE c.contype = 'f' AND c.confrelid = format('%I.patients', other)::regclass AND array_length(c.conkey, 1) = 1
      LOOP
        EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE %I = $1)', fk.tbl, fk.col) INTO refd USING u.id;
        EXIT WHEN refd;
      END LOOP;
      IF refd THEN
        kept := kept || format(' [%s: copy kept, it has records]', other);
      ELSE
        EXECUTE format('DELETE FROM %I.patients WHERE id = $1', other) USING u.id;
        removed := removed + 1;
      END IF;
    END LOOP;
  END LOOP;
  RAISE NOTICE '130: % chart(s) created in the patient''s own practice, % misplaced cop(ies) removed.%', created, removed,
    CASE WHEN kept = '' THEN '' ELSE ' Kept:' || kept END;
END $fix$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('130_sample_accounts_and_chart_repair.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
