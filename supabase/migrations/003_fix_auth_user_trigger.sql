-- Disable database-side Auth profile triggers.
--
-- Diagnosis query used for auth.users trigger inspection:
-- select
--   t.tgname as trigger_name,
--   t.tgenabled as enabled,
--   p.proname as function_name,
--   n.nspname as function_schema,
--   pg_get_triggerdef(t.oid) as trigger_definition
-- from pg_trigger t
-- join pg_class c on c.oid = t.tgrelid
-- join pg_namespace cn on cn.oid = c.relnamespace
-- join pg_proc p on p.oid = t.tgfoid
-- join pg_namespace n on n.oid = p.pronamespace
-- where cn.nspname = 'auth'
--   and c.relname = 'users'
--   and not t.tgisinternal;
--
-- Design decision:
-- ALINE backend owns the user creation transaction:
-- 1. supabaseAdmin.auth.admin.createUser()
-- 2. explicit upsert into public.users using auth.users.id
-- 3. deleteUser() rollback if public.users upsert fails
--
-- Therefore auth.users triggers that create public.users are disabled here.
-- They can fail inside Supabase Auth's transaction and surface only as:
-- "Database error creating new user".

DO $$
DECLARE
  trigger_row record;
BEGIN
  FOR trigger_row IN
    SELECT
      t.tgname as trigger_name,
      n.nspname as function_schema,
      p.proname as function_name,
      pg_get_triggerdef(t.oid) as trigger_definition
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace cn ON cn.oid = c.relnamespace
    JOIN pg_proc p ON p.oid = t.tgfoid
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE cn.nspname = 'auth'
      AND c.relname = 'users'
      AND NOT t.tgisinternal
  LOOP
    RAISE NOTICE 'Existing auth.users trigger: %, function %.%, definition: %',
      trigger_row.trigger_name,
      trigger_row.function_schema,
      trigger_row.function_name,
      trigger_row.trigger_definition;
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
DROP TRIGGER IF EXISTS on_auth_user_created_insert_profile ON auth.users;
DROP TRIGGER IF EXISTS create_profile_on_signup ON auth.users;
DROP TRIGGER IF EXISTS create_profile_for_user ON auth.users;
DROP TRIGGER IF EXISTS handle_new_user ON auth.users;
DROP TRIGGER IF EXISTS users_handle_new_user ON auth.users;
DROP TRIGGER IF EXISTS create_user_profile ON auth.users;

-- Drop only the function introduced by migration 002. Older functions are kept
-- because they may be referenced by projects outside this backend.
DROP FUNCTION IF EXISTS public.aline_handle_new_auth_user();
