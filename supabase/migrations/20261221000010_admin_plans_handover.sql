-- 1. Security: users may change only their own name and phone (not is_platform_admin);
--    owners may change business settings but not admin suspension.
-- 2. Admin suspension of a business.
-- 3. Plan change (upgrade paid now, downgrade at next renewal), cancel and resume.
-- 4. Hand a chat back to the bot from the dashboard.
-- 5. Handover follow-up timing.

-- 1 ------------------------------------------------------------------------------------------
revoke insert, update on public.profiles from anon, authenticated;
grant update (full_name, phone_e164) on public.profiles to authenticated;

alter table public.tenants add column suspended_at timestamptz;
alter table public.tenants add column suspended_reason text;
revoke update on public.tenants from anon, authenticated;
grant update (name, industry, location, default_language, timezone, business_hours, setup_step, is_live, test_numbers)
  on public.tenants to authenticated;

-- 2 ------------------------------------------------------------------------------------------
create or replace function public.admin_suspend(t uuid, suspend boolean, reason text default null) returns void
language plpgsql security definer set search_path = public, private as $$
begin
  if not private.is_platform_admin() then raise exception 'Not allowed'; end if;
  update tenants set suspended_at = case when suspend then now() end,
                     suspended_reason = case when suspend then nullif(trim(reason), '') end
  where id = t;
  insert into audit_log (tenant_id, actor_id, action, entity, entity_id, data)
  values (t, auth.uid(), case when suspend then 'tenant.suspended' else 'tenant.unsuspended' end, 'tenant', t::text,
          jsonb_build_object('reason', reason));
end $$;

-- 3 ------------------------------------------------------------------------------------------
alter table public.subscriptions add column pending_interval billing_interval;

-- Invoice amount follows the pending plan and interval when one is set
create or replace function public.open_invoice(t uuid) returns invoices
language plpgsql security definer set search_path = public, private as $$
declare
  s subscriptions; p plans; inv invoices; v_code text; v_int billing_interval; amount integer; ps timestamptz; renewal boolean;
begin
  select * into s from subscriptions where tenant_id = t for update;
  if not found then raise exception 'No subscription for this business'; end if;
  if s.state = 'cancelled' then raise exception 'This subscription is cancelled. Resume it first.'; end if;

  v_code := coalesce(s.pending_plan_code, s.plan_code);
  v_int := coalesce(s.pending_interval, s.interval);
  select * into p from plans where plans.code = v_code;
  amount := case v_int when 'year' then p.price_year_kes else p.price_month_kes end;
  renewal := s.state in ('active', 'grace') and s.current_period_end is not null;
  ps := case when renewal then s.current_period_end else now() end;

  select * into inv from invoices
  where tenant_id = t and state = 'open' and plan_code = v_code and interval = v_int and amount_kes = amount
    and (not renewal or period_start = ps)
  order by created_at desc limit 1;
  if found then return inv; end if;

  update invoices set state = 'void' where tenant_id = t and state = 'open';
  insert into invoices (tenant_id, subscription_id, plan_code, interval, amount_kes, description,
                        period_start, period_end, due_at)
  values (t, s.id, v_code, v_int, amount,
          p.name || ' plan, ' || case v_int when 'year' then 'yearly' else 'monthly' end,
          ps, ps + private.billing_interval(v_int), case when renewal then ps else now() end)
  returning * into inv;
  return inv;
end $$;

-- Payment also clears a pending change it paid for, and any cancellation
create or replace function public.apply_payment(
  p_invoice uuid, p_gateway text, p_method text, p_ref text, p_amount integer,
  p_phone text default null, p_raw jsonb default null
) returns text
language plpgsql security definer set search_path = public, private as $$
declare
  inv invoices; s subscriptions; pid uuid; ps timestamptz; pe timestamptz;
begin
  select * into inv from invoices where id = p_invoice for update;
  if not found then raise exception 'Unknown invoice %', p_invoice; end if;

  insert into payments (tenant_id, invoice_id, gateway, method, amount_kes, gateway_ref, payer_phone, state, raw)
  values (inv.tenant_id, inv.id, p_gateway, p_method, p_amount, p_ref, p_phone, 'succeeded', p_raw)
  on conflict (gateway, gateway_ref) do nothing
  returning id into pid;
  if pid is null then return 'duplicate'; end if;

  if inv.state = 'paid' then
    insert into audit_log (tenant_id, action, entity, entity_id, data)
    values (inv.tenant_id, 'payment.extra', 'invoice', inv.id::text, jsonb_build_object('ref', p_ref, 'amount', p_amount));
    return 'already_paid';
  end if;
  if p_amount < inv.amount_kes then
    insert into audit_log (tenant_id, action, entity, entity_id, data)
    values (inv.tenant_id, 'payment.short', 'invoice', inv.id::text,
            jsonb_build_object('ref', p_ref, 'amount', p_amount, 'due', inv.amount_kes));
    return 'underpaid';
  end if;

  select * into s from subscriptions where id = inv.subscription_id for update;
  if s.state in ('active', 'grace') and s.current_period_end is not null
     and inv.period_start >= s.current_period_end - interval '1 day' then
    ps := s.current_period_end;
  else
    ps := now();
  end if;
  pe := ps + private.billing_interval(inv.interval);

  update invoices set state = 'paid', paid_at = now(), period_start = ps, period_end = pe where id = inv.id;
  update invoices set state = 'void' where tenant_id = inv.tenant_id and state = 'open' and id <> inv.id;
  update subscriptions set
    state = 'active', plan_code = inv.plan_code, interval = inv.interval,
    pending_plan_code = case when pending_plan_code = inv.plan_code then null else pending_plan_code end,
    pending_interval = case when pending_plan_code = inv.plan_code or pending_plan_code is null then null else pending_interval end,
    cancelled_at = null,
    current_period_start = ps, current_period_end = pe, grace_ends_at = null, updated_at = now()
  where id = s.id;
  insert into audit_log (tenant_id, action, entity, entity_id, data)
  values (inv.tenant_id, 'invoice.paid', 'invoice', inv.id::text,
          jsonb_build_object('gateway', p_gateway, 'ref', p_ref, 'amount', p_amount, 'period_end', pe));
  return 'paid';
end $$;

-- Returns 'changed' (not yet paying), 'pay_now' (upgrade: pay to switch today) or 'next_renewal' (downgrade)
create or replace function public.change_plan(t uuid, p_plan text, p_interval billing_interval) returns text
language plpgsql security definer set search_path = public, private as $$
declare s subscriptions; cur plans; nxt plans; ind industry_kind;
begin
  if not private.has_role(t, 'owner') then raise exception 'Only the business owner can change the plan'; end if;
  select * into s from subscriptions where tenant_id = t for update;
  select * into cur from plans where code = s.plan_code;
  select * into nxt from plans where code = p_plan and is_active;
  if not found then raise exception 'Unknown plan'; end if;
  select industry into ind from tenants where id = t;
  if nxt.product = 'accelerator' and ind not in ('real_estate', 'car_yard') then
    raise exception 'Ad Lead Accelerator plans are for real estate and car yards';
  end if;
  if s.state = 'cancelled' then raise exception 'Resume your subscription first'; end if;

  insert into audit_log (tenant_id, actor_id, action, entity, entity_id, data)
  values (t, auth.uid(), 'plan.change_requested', 'subscription', s.id::text,
          jsonb_build_object('from', s.plan_code, 'to', p_plan, 'interval', p_interval));

  if s.state in ('pending_payment', 'paused') then
    update subscriptions set plan_code = p_plan, interval = p_interval, pending_plan_code = null, pending_interval = null, updated_at = now()
    where id = s.id;
    return 'changed';
  end if;
  if p_plan = s.plan_code and p_interval = s.interval then
    update subscriptions set pending_plan_code = null, pending_interval = null, updated_at = now() where id = s.id;
    update invoices set state = 'void' where tenant_id = t and state = 'open' and period_start > now();
    return 'unchanged';
  end if;
  update subscriptions set pending_plan_code = p_plan, pending_interval = p_interval, updated_at = now() where id = s.id;
  update invoices set state = 'void' where tenant_id = t and state = 'open';
  return case when nxt.price_month_kes > cur.price_month_kes then 'pay_now' else 'next_renewal' end;
end $$;

-- Cancel at the end of the paid period. The bot keeps working until then.
create or replace function public.cancel_subscription(t uuid) returns void
language plpgsql security definer set search_path = public, private, vault as $$
declare sid uuid;
begin
  if not private.has_role(t, 'owner') then raise exception 'Only the business owner can cancel'; end if;
  select paystack_auth_secret into sid from subscriptions where tenant_id = t;
  update subscriptions set cancelled_at = now(), auto_renew_card = false, paystack_auth_secret = null, card_label = null,
    pending_plan_code = null, pending_interval = null,
    state = case when state in ('pending_payment', 'paused') then 'cancelled'::subscription_state else state end,
    updated_at = now()
  where tenant_id = t;
  update invoices set state = 'void' where tenant_id = t and state = 'open';
  if sid is not null then delete from vault.secrets where id = sid; end if;
  insert into audit_log (tenant_id, actor_id, action, entity, entity_id) values (t, auth.uid(), 'subscription.cancelled', 'subscription', t::text);
end $$;

create or replace function public.resume_subscription(t uuid) returns void
language plpgsql security definer set search_path = public, private as $$
begin
  if not private.has_role(t, 'owner') then raise exception 'Only the business owner can do this'; end if;
  update subscriptions set cancelled_at = null,
    state = case when state = 'cancelled' then 'pending_payment'::subscription_state else state end,
    updated_at = now()
  where tenant_id = t;
  insert into audit_log (tenant_id, actor_id, action, entity, entity_id) values (t, auth.uid(), 'subscription.resumed', 'subscription', t::text);
end $$;

-- billing_tick: cancelled subscriptions end quietly at period end and get no renewal invoice
create or replace function public.billing_tick() returns jsonb
language plpgsql security definer set search_path = public, private as $$
declare
  ev jsonb := '[]'::jsonb; r record; inv invoices;
begin
  for r in
    update subscriptions set state = 'cancelled', updated_at = now()
    where cancelled_at is not null and state in ('active', 'grace') and current_period_end <= now()
    returning tenant_id
  loop
    ev := ev || jsonb_build_object('type', 'cancelled', 'tenant_id', r.tenant_id);
  end loop;

  for r in
    select s.tenant_id from subscriptions s
    where s.state = 'active' and s.cancelled_at is null and s.current_period_end <= now() + interval '3 days'
      and not exists (select 1 from invoices i where i.tenant_id = s.tenant_id and i.state = 'open'
                        and i.period_start = s.current_period_end)
  loop
    inv := open_invoice(r.tenant_id);
    ev := ev || jsonb_build_object('type', 'invoice_created', 'tenant_id', r.tenant_id, 'invoice_id', inv.id,
                                   'amount', inv.amount_kes, 'due_at', inv.due_at);
  end loop;

  for r in
    update subscriptions set state = 'grace', grace_ends_at = current_period_end + interval '3 days', updated_at = now()
    where state = 'active' and cancelled_at is null and current_period_end <= now()
    returning tenant_id, grace_ends_at
  loop
    ev := ev || jsonb_build_object('type', 'grace', 'tenant_id', r.tenant_id, 'grace_ends_at', r.grace_ends_at);
  end loop;

  for r in
    update subscriptions set state = 'paused', updated_at = now()
    where state = 'grace' and grace_ends_at <= now()
    returning tenant_id
  loop
    ev := ev || jsonb_build_object('type', 'paused', 'tenant_id', r.tenant_id);
    insert into audit_log (tenant_id, action, entity, entity_id) values (r.tenant_id, 'subscription.paused', 'subscription', r.tenant_id::text);
  end loop;

  for r in
    select i.id, i.tenant_id, i.amount_kes from invoices i
    join subscriptions s on s.id = i.subscription_id
    where i.state = 'open' and i.due_at <= now() and s.auto_renew_card and s.paystack_auth_secret is not null
      and s.state in ('active', 'grace') and s.cancelled_at is null and i.charge_attempts < 3
      and (i.last_charge_at is null or i.last_charge_at < now() - interval '23 hours')
  loop
    update invoices set charge_attempts = charge_attempts + 1, last_charge_at = now() where id = r.id;
    ev := ev || jsonb_build_object('type', 'charge_card', 'tenant_id', r.tenant_id, 'invoice_id', r.id, 'amount', r.amount_kes);
  end loop;

  return ev;
end $$;

-- 4 ------------------------------------------------------------------------------------------
create or replace function public.hand_back_to_bot(conv uuid) returns void
language plpgsql security definer set search_path = public, private as $$
declare t uuid;
begin
  select tenant_id into t from conversations where id = conv;
  if t is null or not private.has_role(t, 'manager') then raise exception 'Not allowed'; end if;
  update handovers set state = 'done', done_at = now()
  where conversation_id = conv and state in ('assigned', 'accepted', 'reassigned', 'escalated');
  update conversations set state = 'bot', paused_until = null where id = conv;
  insert into audit_log (tenant_id, actor_id, action, entity, entity_id) values (t, auth.uid(), 'chat.handed_back', 'conversation', conv::text);
end $$;

-- 5 ------------------------------------------------------------------------------------------
alter table public.bot_settings add column handover_timeout_min smallint not null default 30
  check (handover_timeout_min between 5 and 1440);

-- Grants
revoke execute on function public.admin_suspend(uuid, boolean, text) from public, anon;
revoke execute on function public.change_plan(uuid, text, billing_interval) from public, anon;
revoke execute on function public.cancel_subscription(uuid) from public, anon;
revoke execute on function public.resume_subscription(uuid) from public, anon;
revoke execute on function public.hand_back_to_bot(uuid) from public, anon;
grant execute on function public.admin_suspend(uuid, boolean, text), public.change_plan(uuid, text, billing_interval),
  public.cancel_subscription(uuid), public.resume_subscription(uuid), public.hand_back_to_bot(uuid)
  to authenticated, service_role;
