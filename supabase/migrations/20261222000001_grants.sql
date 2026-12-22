-- PoliteAsk — table privileges (applied live 2026-12-22).
-- The init migration enables RLS but PostgREST and the Edge Functions
-- also need table-level privileges for the authenticated and
-- service_role roles; RLS policies still gate every row.
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
