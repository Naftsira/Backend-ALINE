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
