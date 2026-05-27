# Auth Flow

## Backend Supabase Keys

Backend admin operations must use one of these server-only keys:

- `SUPABASE_SERVICE_ROLE_KEY`
- `SUPABASE_SECRET_KEY`

Do not use these keys in frontend code or any public bundle. The backend validates the admin key at startup and rejects keys that look like temporary, publishable, anon, or non-`service_role` JWT keys.

Do not use these for admin operations:

- `SUPABASE_ANON_KEY`
- `sb_publishable_*`
- `sb_temp_*`
- any browser/SSR user-session client

## User Creation Flow

The backend creates users in two steps:

1. Create the Auth user via `supabaseAdmin.auth.admin.createUser()`.
2. Insert the matching `public.users` row with the same `id` as `auth.users.id`.

`public.users` is the source of truth for role and company membership. The Auth user metadata includes `full_name`, `company_id`, and `role` only for compatibility with existing Supabase Auth hooks/triggers; backend authorization should read from `public.users` or verified JWT claims, not trust client-provided metadata.

Required `public.users` fields:

- `id`
- `company_id`
- `email`
- `full_name`
- `role`

Before creating the Auth user, the backend verifies that `company_id` exists in `public.companies`. The profile write uses an idempotent upsert by `id` so older Auth triggers that already create `public.users` do not break registration. If writing `public.users` fails, the backend rolls back the Auth user with `supabaseAdmin.auth.admin.deleteUser(authUser.id)`.

If Supabase Auth returns `Database error creating new user`, the failure usually comes from a database-side effect while Supabase Auth inserts into `auth.users`. The most common cause is an `auth.users` trigger/function such as `on_auth_user_created`, `handle_new_user`, or `create_profile_for_user` trying to insert/update `public.users` and failing because metadata is incomplete, an enum cast fails, a company FK is invalid, or the trigger function lacks the right `SECURITY DEFINER` / `search_path`.

ALINE deliberately makes the backend route the owner of the `public.users` flow. Because of that, Auth triggers that create `public.users` must either be non-blocking or disabled. The current migration path disables profile-creation triggers and leaves backend code responsible for the explicit `public.users` upsert.

Run this diagnosis query in Supabase SQL Editor before and after applying the fix:

```sql
-- supabase/debug/list-auth-user-triggers.sql
select
  t.tgname as trigger_name,
  t.tgenabled as enabled,
  p.proname as function_name,
  n.nspname as function_schema,
  pg_get_triggerdef(t.oid) as trigger_definition
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace cn on cn.oid = c.relnamespace
join pg_proc p on p.oid = t.tgfoid
join pg_namespace n on n.oid = p.pronamespace
where cn.nspname = 'auth'
  and c.relname = 'users'
  and not t.tgisinternal;
```

To inspect a trigger function body, use the function name returned by the query:

```sql
select pg_get_functiondef('public.handle_new_user()'::regprocedure);
```

Fix sequence:

1. Run `supabase/debug/list-auth-user-triggers.sql` and save the output.
2. Apply `supabase/migrations/003_fix_auth_user_trigger.sql`.
3. Run `supabase/debug/list-auth-user-triggers.sql` again; profile triggers should be gone.
4. Rerun `npm run test:create-user` from `express/`.
5. Check that the Auth user was created and the matching `public.users` row uses the same `id`.

## Sessions

`user_sessions` requires `user_id`, `jwt_jti`, and `expires_at`. The backend must not insert a custom session row when the Supabase access token does not include a real `jti` or expiration. In that case, ALINE relies on Supabase Auth's built-in session and skips the custom `user_sessions` row.

## Test Script

Run the backend create-user smoke test from the `express` directory:

```bash
cd express
npm run test:create-user
```

The script loads `.env`, creates a temporary Auth user with `supabaseAdmin`, inserts the matching `public.users` row using the first company in `public.companies`, prints the Auth user id, and cleans up by default.

To keep the created test user for debugging:

```bash
CLEANUP_TEST_USER=false npm run test:create-user
```
