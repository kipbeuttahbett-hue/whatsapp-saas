-- Security hardening after Supabase advisor review (21 Dec 2026)

-- Helper functions used by RLS move to a schema the API does not expose
create schema if not exists private;
grant usage on schema private to anon, authenticated, service_role;

alter function public.is_platform_admin() set schema private;
alter function public.has_role(uuid, member_role) set schema private;
alter function public.plan_limit(uuid, text) set schema private;
alter function private.is_platform_admin() set search_path = public, private;
alter function private.has_role(uuid, member_role) set search_path = public, private;
alter function private.plan_limit(uuid, text) set search_path = public, private;
alter function public.enforce_faq_limit() set search_path = public, private;
alter function public.enforce_campaign_limit() set search_path = public, private;
grant execute on function private.is_platform_admin() to anon, authenticated, service_role;
grant execute on function private.has_role(uuid, member_role) to anon, authenticated, service_role;
grant execute on function private.plan_limit(uuid, text) to authenticated, service_role;

-- Fixed search path for the FAQ search helper
alter function public.faq_search_doc(text, text[]) set search_path = pg_catalog;

-- Extensions out of public
create schema if not exists extensions;
alter extension pg_trgm set schema extensions;
drop extension if exists pg_net;
create extension pg_net schema extensions;

-- profiles: evaluate auth.uid() once per query
drop policy "own profile" on profiles;
create policy "own profile" on profiles for all
  using (id = (select auth.uid()) or private.is_platform_admin())
  with check (id = (select auth.uid()) or private.is_platform_admin());

-- plans: one read policy; admin policy only for writes
drop policy "admin edits plans" on plans;
create policy "admin inserts plans" on plans for insert with check (private.is_platform_admin());
create policy "admin updates plans" on plans for update using (private.is_platform_admin());
create policy "admin deletes plans" on plans for delete using (private.is_platform_admin());

-- tenant_members: one read policy; owners manage writes
drop policy "owners manage" on tenant_members;
create policy "owners add members" on tenant_members for insert with check (private.has_role(tenant_id, 'owner'));
create policy "owners change members" on tenant_members for update using (private.has_role(tenant_id, 'owner'));
create policy "owners remove members" on tenant_members for delete using (private.has_role(tenant_id, 'owner'));
