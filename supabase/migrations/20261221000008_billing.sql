-- Billing: invoices, payments, renewals, grace and pause.
-- All money logic lives here so it runs atomically and the same way for Paystack, M-Pesa and manual payments.
-- Edge Function `billing` calls these as service_role; admins call admin_mark_paid.

alter table invoices add column charge_attempts smallint not null default 0;
alter table invoices add column last_charge_at timestamptz;
alter table subscriptions add column card_label text;          -- e.g. "Visa ending 4081", shown in the dashboard

create or replace function private.billing_interval(i billing_interval) returns interval
language sql immutable set search_path = pg_catalog as $$
  select case i when 'year' then interval '1 year' else interval '1 month' end;
$$;

-- The invoice a tenant should pay next: reuse a matching open one, otherwise void stale ones and create it.
-- Renewals (active/grace) start at current_period_end; first payments and paused accounts start on payment.
create or replace function public.open_invoice(t uuid) returns invoices
language plpgsql security definer set search_path = public, private as $$
declare
  s subscriptions; p plans; inv invoices; code text; amount integer; ps timestamptz; renewal boolean;
begin
  select * into s from subscriptions where tenant_id = t for update;
  if not found then raise exception 'No subscription for this business'; end if;
  if s.state = 'cancelled' then raise exception 'This subscription is cancelled'; end if;

  code := coalesce(s.pending_plan_code, s.plan_code);
  select * into p from plans where plans.code = open_invoice.code;
  amount := case s.interval when 'year' then p.price_year_kes else p.price_month_kes end;
  renewal := s.state in ('active', 'grace') and s.current_period_end is not null;
  ps := case when renewal then s.current_period_end else now() end;

  select * into inv from invoices
  where tenant_id = t and state = 'open' and plan_code = code and interval = s.interval and amount_kes = amount
    and (not renewal or period_start = ps)
  order by created_at desc limit 1;
  if found then return inv; end if;

  update invoices set state = 'void' where tenant_id = t and state = 'open';
  insert into invoices (tenant_id, subscription_id, plan_code, interval, amount_kes, description,
                        period_start, period_end, due_at)
  values (t, s.id, code, s.interval, amount,
          p.name || ' plan, ' || case s.interval when 'year' then 'yearly' else 'monthly' end,
          ps, ps + private.billing_interval(s.interval), case when renewal then ps else now() end)
  returning * into inv;
  return inv;
end $$;

-- Record a payment and extend the subscription. Idempotent on (gateway, ref): retries return 'duplicate'.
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
  -- Paying a renewal before or during grace continues the period; otherwise a new period starts today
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
    current_period_start = ps, current_period_end = pe, grace_ends_at = null, updated_at = now()
  where id = s.id;
  insert into audit_log (tenant_id, action, entity, entity_id, data)
  values (inv.tenant_id, 'invoice.paid', 'invoice', inv.id::text,
          jsonb_build_object('gateway', p_gateway, 'ref', p_ref, 'amount', p_amount, 'period_end', pe));
  return 'paid';
end $$;

-- Hourly: create renewal invoices 3 days ahead, move overdue accounts to grace, pause after 3 days of grace.
-- Returns the events so the Edge Function can send reminders and charge saved cards.
create or replace function public.billing_tick() returns jsonb
language plpgsql security definer set search_path = public, private as $$
declare
  ev jsonb := '[]'::jsonb; r record; inv invoices;
begin
  -- 1. Renewal invoices
  for r in
    select s.tenant_id from subscriptions s
    where s.state = 'active' and s.current_period_end <= now() + interval '3 days'
      and not exists (select 1 from invoices i where i.tenant_id = s.tenant_id and i.state = 'open'
                        and i.period_start = s.current_period_end)
  loop
    inv := open_invoice(r.tenant_id);
    ev := ev || jsonb_build_object('type', 'invoice_created', 'tenant_id', r.tenant_id, 'invoice_id', inv.id,
                                   'amount', inv.amount_kes, 'due_at', inv.due_at);
  end loop;

  -- 2. Period ended without payment: 3-day grace
  for r in
    update subscriptions set state = 'grace', grace_ends_at = current_period_end + interval '3 days', updated_at = now()
    where state = 'active' and current_period_end <= now()
    returning tenant_id, grace_ends_at
  loop
    ev := ev || jsonb_build_object('type', 'grace', 'tenant_id', r.tenant_id, 'grace_ends_at', r.grace_ends_at);
  end loop;

  -- 3. Grace over: pause the bot
  for r in
    update subscriptions set state = 'paused', updated_at = now()
    where state = 'grace' and grace_ends_at <= now()
    returning tenant_id
  loop
    ev := ev || jsonb_build_object('type', 'paused', 'tenant_id', r.tenant_id);
    insert into audit_log (tenant_id, action, entity, entity_id) values (r.tenant_id, 'subscription.paused', 'subscription', r.tenant_id::text);
  end loop;

  -- 4. Saved cards to charge: due invoices, at most 3 tries, one a day
  for r in
    select i.id, i.tenant_id, i.amount_kes from invoices i
    join subscriptions s on s.id = i.subscription_id
    where i.state = 'open' and i.due_at <= now() and s.auto_renew_card and s.paystack_auth_secret is not null
      and s.state in ('active', 'grace') and i.charge_attempts < 3
      and (i.last_charge_at is null or i.last_charge_at < now() - interval '23 hours')
  loop
    update invoices set charge_attempts = charge_attempts + 1, last_charge_at = now() where id = r.id;
    ev := ev || jsonb_build_object('type', 'charge_card', 'tenant_id', r.tenant_id, 'invoice_id', r.id, 'amount', r.amount_kes);
  end loop;

  return ev;
end $$;

-- Saved card (Paystack authorization code) lives in Vault, never in a table column.
create or replace function public.save_card_auth(t uuid, code text, label text) returns void
language plpgsql security definer set search_path = public, vault as $$
declare sid uuid;
begin
  select paystack_auth_secret into sid from subscriptions where tenant_id = t;
  if sid is not null and exists (select 1 from vault.secrets where id = sid) then
    perform vault.update_secret(sid, code);
  else
    sid := vault.create_secret(code, 'paystack_auth_' || t::text, 'Paystack card authorization');
  end if;
  update subscriptions set paystack_auth_secret = sid, card_label = label, auto_renew_card = true, updated_at = now()
  where tenant_id = t;
end $$;

create or replace function public.card_auth_code(t uuid) returns text
language sql stable security definer set search_path = public, vault as $$
  select d.decrypted_secret from subscriptions s join vault.decrypted_secrets d on d.id = s.paystack_auth_secret
  where s.tenant_id = t;
$$;

-- Owner turns auto-renew off: forget the card
create or replace function public.remove_card(t uuid) returns void
language plpgsql security definer set search_path = public, private, vault as $$
declare sid uuid;
begin
  if not private.has_role(t, 'owner') then raise exception 'Only the business owner can do this'; end if;
  select paystack_auth_secret into sid from subscriptions where tenant_id = t;
  update subscriptions set paystack_auth_secret = null, card_label = null, auto_renew_card = false, updated_at = now()
  where tenant_id = t;
  if sid is not null then delete from vault.secrets where id = sid; end if;
end $$;

-- Platform admin records a payment received outside Paystack (bank, M-Pesa to till)
create or replace function public.admin_mark_paid(p_invoice uuid, p_ref text, p_method text default 'mpesa') returns text
language plpgsql security definer set search_path = public, private as $$
declare res text;
begin
  if not private.is_platform_admin() then raise exception 'Not allowed'; end if;
  if coalesce(trim(p_ref), '') = '' then raise exception 'Enter the payment reference'; end if;
  res := apply_payment(p_invoice, 'manual', p_method, trim(p_ref),
                       (select amount_kes from invoices where id = p_invoice), null,
                       jsonb_build_object('by', auth.uid()));
  update audit_log set actor_id = auth.uid()
  where id = (select max(id) from audit_log where entity_id = p_invoice::text);
  return res;
end $$;

revoke execute on function public.open_invoice(uuid) from public, anon, authenticated;
revoke execute on function public.apply_payment(uuid, text, text, text, integer, text, jsonb) from public, anon, authenticated;
revoke execute on function public.billing_tick() from public, anon, authenticated;
revoke execute on function public.save_card_auth(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.card_auth_code(uuid) from public, anon, authenticated;
revoke execute on function public.remove_card(uuid) from public, anon;
revoke execute on function public.admin_mark_paid(uuid, text, text) from public, anon;
revoke execute on function private.billing_interval(billing_interval) from public, anon, authenticated;
grant execute on function public.open_invoice(uuid), public.apply_payment(uuid, text, text, text, integer, text, jsonb),
  public.billing_tick(), public.save_card_auth(uuid, text, text), public.card_auth_code(uuid) to service_role;
grant execute on function public.remove_card(uuid), public.admin_mark_paid(uuid, text, text) to authenticated, service_role;
grant execute on function private.billing_interval(billing_interval) to service_role;

-- Hourly billing tick (minute 7 to stay clear of the top of the hour)
select cron.schedule('billing-tick', '7 * * * *', $$
  select net.http_post(
    url := 'https://axegpixvwbtcfiluajtr.supabase.co/functions/v1/billing/tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Scheduler-Secret', (select decrypted_secret from vault.decrypted_secrets where name = 'scheduler_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000);
$$);
