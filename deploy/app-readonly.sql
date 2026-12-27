-- The role Vigie reads the app's database with. Run as a superuser, and again after each migration:
-- a new table or column stays unreadable until then, which is the safe way round.
--   psql "$DATABASE_URL" -v password="'choose-one'" -f deploy/app-readonly.sql
-- A secret can be in a column whose name does not say so, such as settings in JSON. Name those to hide them too:
--   -v hide="'account.settings, task.payload'"
-- Read the warnings at the end: they name what is open to every role of your database, and so to this one.
\if :{?hide}
\else
  \set hide ''''''
\endif
SELECT set_config('vigie.hide', :hide, false) AS hidden;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'vigie_ro') THEN CREATE ROLE vigie_ro LOGIN; END IF;
END $$;
ALTER ROLE vigie_ro PASSWORD :password;
ALTER ROLE vigie_ro SET default_transaction_read_only = on;
ALTER ROLE vigie_ro SET statement_timeout = '30s';
ALTER ROLE vigie_ro SET idle_in_transaction_session_timeout = '60s';
-- One Vigie opens up to 7, and the old and the new one overlap for a moment when you update.
ALTER ROLE vigie_ro CONNECTION LIMIT 15;
DO $$
DECLARE one record;
BEGIN
  -- Only when it has them: a managed Postgres lets nobody touch these.
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'vigie_ro' AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)) THEN
    ALTER ROLE vigie_ro NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS;
  END IF;
  FOR one IN SELECT roleid::regrole AS name FROM pg_auth_members WHERE member = 'vigie_ro'::regrole LOOP
    EXECUTE format('REVOKE %s FROM vigie_ro', one.name);
  END LOOP;
END $$;
GRANT USAGE ON SCHEMA public TO vigie_ro;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM vigie_ro;
DO $$
DECLARE
  -- Keep these two the same as SECRET_COLUMN and NOT_SECRET in server/lib/appdb.ts.
  secret constant text := '(password|passwd|passphrase|passcode|pwd|secret|token|hash|otp|credential|cookie|jwt|api_?key|(private|signing|encryption|access)_?key|salt|(secure|pin)_?code|(backup|recovery|reset|login|verification|activation|access|invite)_?codes?|code_?verifier|(^|_)(pin|cvv|cvc)$|webdoc)';
  not_secret constant text := '(expires_?at|revoked_?at|access_?mode|consent)$';
  hide constant text[] := string_to_array(replace(lower(current_setting('vigie.hide')), ' ', ''), ',');
  one record;
BEGIN
  FOR one IN
    SELECT table_name, string_agg(quote_ident(column_name), ', ') AS columns
    FROM information_schema.columns c
    JOIN information_schema.tables t USING (table_schema, table_name)
    WHERE table_schema = 'public' AND t.table_type = 'BASE TABLE'
      AND NOT (column_name ~* secret AND column_name !~* not_secret)
      -- It holds what it is made from.
      AND NOT coalesce(generation_expression ~* secret, false)
      AND table_name <> 'verification'
      AND NOT lower(table_name) = ANY (hide) AND NOT lower(table_name || '.' || column_name) = ANY (hide)
    GROUP BY table_name
  LOOP
    EXECUTE format('GRANT SELECT (%s) ON public.%I TO vigie_ro', one.columns, one.table_name);
  END LOOP;

  FOR one IN
    SELECT format('%I.%I', n.nspname, c.relname) AS name, string_agg(quote_ident(a.attname), ', ') AS columns
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid
    WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND a.attnum > 0 AND NOT a.attisdropped
      AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      AND ((a.attname ~* secret AND a.attname !~* not_secret) OR lower(c.relname) = ANY (hide) OR lower(c.relname || '.' || a.attname) = ANY (hide))
      AND has_schema_privilege('vigie_ro', n.oid, 'USAGE') AND has_column_privilege('vigie_ro', c.oid, a.attnum, 'SELECT')
    GROUP BY 1
  LOOP
    RAISE WARNING 'Every role can read % of %. Vigie keeps SQL off until you run: REVOKE SELECT ON % FROM PUBLIC', one.columns, one.name, one.name;
  END LOOP;

  FOR one IN
    SELECT p.oid::regprocedure AS name
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.prosecdef AND p.prorettype NOT IN ('trigger'::regtype, 'event_trigger'::regtype)
      AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      AND has_schema_privilege('vigie_ro', n.oid, 'USAGE') AND has_function_privilege('vigie_ro', p.oid, 'EXECUTE')
      AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  LOOP
    RAISE WARNING 'Every role can call %, which reads with the rights of its owner. If it gives a secret: REVOKE EXECUTE ON FUNCTION % FROM PUBLIC', one.name, one.name;
  END LOOP;

  FOR one IN
    SELECT DISTINCT split_part(setting, '=', 1) AS name FROM pg_db_role_setting, unnest(setconfig) AS setting
    WHERE split_part(setting, '=', 1) LIKE '%.%' AND split_part(setting, '=', 1) ~* secret
  LOOP
    RAISE WARNING 'Every role can read the setting %. Keep that secret outside the database.', one.name;
  END LOOP;
END $$;
