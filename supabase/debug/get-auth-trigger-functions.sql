-- Replace public.handle_new_user() with the function name returned by
-- list-auth-user-triggers.sql.
select pg_get_functiondef('public.handle_new_user()'::regprocedure);
