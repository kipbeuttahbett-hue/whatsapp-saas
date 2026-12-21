-- create_tenant: refuse anonymous calls, short names, unknown plans, more than 5 businesses per owner

create or replace function public.create_tenant(p_name text, p_industry industry_kind, p_plan text,
                                         p_interval billing_interval default 'month')
returns uuid language plpgsql security definer set search_path = public, private as $$
declare t uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in first';
  end if;
  if length(trim(coalesce(p_name, ''))) < 2 then
    raise exception 'Business name is too short';
  end if;
  if not exists (select 1 from plans where code = p_plan and is_active) then
    raise exception 'Unknown plan %', p_plan;
  end if;
  if (select count(*) from tenant_members where user_id = auth.uid() and role = 'owner') >= 5 then
    raise exception 'Limit of 5 businesses per account';
  end if;
  insert into tenants (name, slug, industry, created_by)
  values (trim(p_name),
          lower(regexp_replace(trim(p_name), '[^a-zA-Z0-9]+', '-', 'g')) || '-' || substr(gen_random_uuid()::text, 1, 6),
          p_industry, auth.uid())
  returning id into t;
  insert into tenant_members (tenant_id, user_id, role) values (t, auth.uid(), 'owner');
  insert into bot_settings (tenant_id) values (t);
  insert into subscriptions (tenant_id, plan_code, interval) values (t, p_plan, p_interval);
  return t;
end $$;
revoke execute on function public.create_tenant(text, industry_kind, text, billing_interval) from public, anon;
grant  execute on function public.create_tenant(text, industry_kind, text, billing_interval) to authenticated;
