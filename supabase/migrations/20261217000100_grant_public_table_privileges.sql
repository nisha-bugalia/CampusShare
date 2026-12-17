-- ============================================================
-- CampusShare: Ensure authenticated & service_role privileges
-- on all public schema tables, sequences, and functions.
-- Fixes "permission denied for table profiles" on fresh projects
-- where default schema grants were not applied automatically.
-- ============================================================

grant usage on schema public to anon, authenticated, service_role;

grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;

grant usage, select on all sequences in schema public to authenticated, service_role;

alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;

alter default privileges in schema public
  grant usage, select on sequences to authenticated;
