-- Functions, row-level security, queues and plan seed
-- ---------------------------------------------------------------------
-- Helper functions
-- ---------------------------------------------------------------------
create or replace function is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_platform_admin from profiles where id = auth.uid()), false);
$$;

create or replace function has_role(t uuid, min_role member_role) returns boolean
language sql stable security definer set search_path = public as $$
  select is_platform_admin() or exists (
    select 1 from tenant_members m
    where m.tenant_id = t and m.user_id = auth.uid()
      and case min_role
            when 'viewer'  then true
            when 'manager' then m.role in ('owner', 'manager')
            when 'owner'   then m.role = 'owner'
          end);
$$;

-- Plan limit for a tenant: number (-1 = unlimited) or boolean, from plans.limits
create or replace function plan_limit(t uuid, key text) returns jsonb
language sql stable security definer set search_path = public as $$
  select p.limits -> key
  from subscriptions s join plans p on p.code = s.plan_code
  where s.tenant_id = t;
$$;

-- Atomic usage increment; returns the new value
create or replace function bump_usage(t uuid, field text, n integer default 1) returns integer
language plpgsql security definer set search_path = public as $$
declare v integer;
begin
  if field not in ('conversations','messages_in','messages_out','ai_replies','handovers') then
    raise exception 'bad usage field %', field;
  end if;
  insert into usage_counters (tenant_id, month) values (t, date_trunc('month', now())::date)
  on conflict do nothing;
  execute format('update usage_counters set %I = %I + $1 where tenant_id = $2 and month = $3 returning %I',
                 field, field, field)
    into v using n, t, date_trunc('month', now())::date;
  return v;
end $$;

-- Round-robin staff pick; the row lock stops two leads taking the same slot
create or replace function next_staff(t uuid) returns staff
language plpgsql security definer set search_path = public as $$
declare s staff;
begin
  select * into s from staff
  where tenant_id = t and is_active
  order by last_assigned_at asc
  limit 1
  for update skip locked;
  if found then
    update staff set last_assigned_at = now() where id = s.id;
  end if;
  return s;
end $$;

-- Scheduler: claim due jobs without two workers taking the same one
create or replace function claim_jobs(max_jobs integer default 50) returns setof scheduled_jobs
language sql security definer set search_path = public as $$
  update scheduled_jobs j set state = 'running', attempts = attempts + 1
  where j.id in (
    select id from scheduled_jobs
    where state = 'pending' and run_at <= now()
    order by run_at
    limit max_jobs
    for update skip locked)
  returning j.*;
$$;

-- New tenant: creator becomes owner, bot settings row created
create or replace function create_tenant(p_name text, p_industry industry_kind, p_plan text,
                                         p_interval billing_interval default 'month')
returns uuid language plpgsql security definer set search_path = public as $$
declare t uuid;
begin
  insert into tenants (name, slug, industry, created_by)
  values (p_name,
          lower(regexp_replace(p_name, '[^a-zA-Z0-9]+', '-', 'g')) || '-' || substr(gen_random_uuid()::text, 1, 6),
          p_industry, auth.uid())
  returning id into t;
  insert into tenant_members (tenant_id, user_id, role) values (t, auth.uid(), 'owner');
  insert into bot_settings (tenant_id) values (t);
  insert into subscriptions (tenant_id, plan_code, interval) values (t, p_plan, p_interval);
  return t;
end $$;

-- Enforce the FAQ limit in the database, not only in the app
create or replace function enforce_faq_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare lim integer := coalesce((plan_limit(new.tenant_id, 'faqs'))::int, 0);
begin
  if lim >= 0 and (select count(*) from faqs where tenant_id = new.tenant_id) >= lim then
    raise exception 'Your plan allows % questions. Upgrade to add more.', lim;
  end if;
  return new;
end $$;
create trigger faq_limit before insert on faqs for each row execute function enforce_faq_limit();

create or replace function enforce_campaign_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare lim integer := coalesce((plan_limit(new.tenant_id, 'campaigns'))::int, 0);
begin
  if new.state = 'active' and lim >= 0 and
     (select count(*) from campaigns where tenant_id = new.tenant_id and state = 'active' and id <> new.id) >= lim then
    raise exception 'Your plan allows % active campaigns.', lim;
  end if;
  return new;
end $$;
create trigger campaign_limit before insert or update of state on campaigns
for each row execute function enforce_campaign_limit();

-- ---------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------
alter table profiles enable row level security;
create policy "own profile" on profiles for all using (id = auth.uid() or is_platform_admin())
  with check (id = auth.uid() or is_platform_admin());

alter table tenants enable row level security;
create policy "members read"  on tenants for select using (has_role(id, 'viewer'));
create policy "owners update" on tenants for update using (has_role(id, 'owner'));
-- inserts go through create_tenant()

alter table tenant_members enable row level security;
create policy "members read"  on tenant_members for select using (has_role(tenant_id, 'viewer'));
create policy "owners manage" on tenant_members for all using (has_role(tenant_id, 'owner'))
  with check (has_role(tenant_id, 'owner'));

alter table plans enable row level security;
create policy "anyone reads active plans" on plans for select using (is_active or is_platform_admin());
create policy "admin edits plans" on plans for all using (is_platform_admin()) with check (is_platform_admin());

-- Billing tables: members read, only the server writes (service role)
alter table subscriptions enable row level security;
create policy "members read" on subscriptions for select using (has_role(tenant_id, 'viewer'));
alter table invoices enable row level security;
create policy "members read" on invoices for select using (has_role(tenant_id, 'viewer'));
alter table payments enable row level security;
create policy "members read" on payments for select using (has_role(tenant_id, 'viewer'));
alter table usage_counters enable row level security;
create policy "members read" on usage_counters for select using (has_role(tenant_id, 'viewer'));
alter table channels enable row level security;
create policy "members read" on channels for select using (has_role(tenant_id, 'viewer'));
alter table messages enable row level security;
create policy "members read" on messages for select using (has_role(tenant_id, 'viewer'));
alter table handovers enable row level security;
create policy "members read" on handovers for select using (has_role(tenant_id, 'viewer'));
alter table chat_payments enable row level security;
create policy "members read" on chat_payments for select using (has_role(tenant_id, 'viewer'));
alter table audit_log enable row level security;
create policy "owners read" on audit_log for select using (has_role(tenant_id, 'owner'));
alter table scheduled_jobs enable row level security;   -- server only
alter table webhook_events enable row level security;   -- server only

-- Content tables: viewers read, managers and owners write
do $$
declare tbl text;
begin
  foreach tbl in array array['bot_settings','faqs','flows','flow_questions','menu_items','campaigns',
                             'staff','contacts','conversations','leads','bookings','integrations']
  loop
    execute format('alter table %I enable row level security', tbl);
    execute format('create policy "members read" on %I for select using (has_role(tenant_id, ''viewer''))', tbl);
    execute format('create policy "managers write" on %I for insert with check (has_role(tenant_id, ''manager''))', tbl);
    execute format('create policy "managers update" on %I for update using (has_role(tenant_id, ''manager''))', tbl);
    execute format('create policy "managers delete" on %I for delete using (has_role(tenant_id, ''manager''))', tbl);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Queues and scheduler tick
-- ---------------------------------------------------------------------
select pgmq.create('inbound');     -- wa-inbound -> bot-engine
select pgmq.create('outbound');    -- bot-engine -> wa-send

-- Every minute, call the scheduler Edge Function (set the URL and key as Vault secrets first)
-- select cron.schedule('scheduler-tick', '* * * * *', $$
--   select net.http_post(
--     url := (select decrypted_secret from vault.decrypted_secrets where name = 'scheduler_url'),
--     headers := jsonb_build_object('Authorization', 'Bearer ' ||
--       (select decrypted_secret from vault.decrypted_secrets where name = 'service_key')));
-- $$);

-- ---------------------------------------------------------------------
-- Seed: plans (product and feature lock v1.0). -1 = unlimited.
-- ---------------------------------------------------------------------
insert into plans (code, product, name, price_month_kes, price_year_kes, sort_order, limits) values
('soko', 'chatbot', 'Soko', 1500, 15000, 1,
 '{"channels":1,"faqs":20,"ai_replies_month":100,"lead_capture":false,"follow_ups":0,
   "mpesa_in_chat":false,"mpesa_receipts":false,"bookings":false,"booking_reminders":false,
   "campaigns":0,"staff_escalation":false,"export":"none","weekly_report":false}'),
('biashara', 'chatbot', 'Biashara', 3500, 35000, 2,
 '{"channels":1,"faqs":-1,"ai_replies_month":1000,"lead_capture":true,"follow_ups":1,
   "mpesa_in_chat":true,"mpesa_receipts":false,"bookings":false,"booking_reminders":false,
   "campaigns":0,"staff_escalation":false,"export":"csv","weekly_report":true}'),
('wekeza', 'chatbot', 'Wekeza', 7500, 75000, 3,
 '{"channels":3,"faqs":-1,"ai_replies_month":5000,"lead_capture":true,"follow_ups":3,
   "mpesa_in_chat":true,"mpesa_receipts":true,"bookings":true,"booking_reminders":true,
   "campaigns":0,"staff_escalation":false,"export":"csv_sheets","weekly_report":true}'),
('accelerator', 'accelerator', 'Accelerator', 6000, 60000, 4,
 '{"channels":1,"faqs":-1,"ai_replies_month":2000,"lead_capture":true,"follow_ups":1,
   "mpesa_in_chat":true,"mpesa_receipts":false,"bookings":true,"booking_reminders":false,
   "campaigns":5,"staff_escalation":false,"export":"csv","weekly_report":true}'),
('accelerator_pro', 'accelerator', 'Accelerator Pro', 12000, 120000, 5,
 '{"channels":1,"faqs":-1,"ai_replies_month":5000,"lead_capture":true,"follow_ups":3,
   "mpesa_in_chat":true,"mpesa_receipts":false,"bookings":true,"booking_reminders":true,
   "campaigns":-1,"staff_escalation":true,"export":"csv","weekly_report":true}');

-- ---------------------------------------------------------------------
-- Function access: Supabase exposes public functions over the API.
-- Server-only functions are closed to anon and logged-in users.
-- ---------------------------------------------------------------------
revoke execute on function bump_usage(uuid, text, integer) from public, anon, authenticated;
revoke execute on function next_staff(uuid)                from public, anon, authenticated;
revoke execute on function claim_jobs(integer)             from public, anon, authenticated;
revoke execute on function enforce_faq_limit()             from public, anon, authenticated;
revoke execute on function enforce_campaign_limit()        from public, anon, authenticated;
revoke execute on function create_tenant(text, industry_kind, text, billing_interval) from public, anon;
grant  execute on function create_tenant(text, industry_kind, text, billing_interval) to authenticated;
revoke execute on function plan_limit(uuid, text)          from public, anon;
grant  execute on function plan_limit(uuid, text)          to authenticated;
