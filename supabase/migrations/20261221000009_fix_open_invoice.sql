-- open_invoice: rename the plan-code variable (PL/pgSQL could not resolve open_invoice.code)

create or replace function public.open_invoice(t uuid) returns invoices
language plpgsql security definer set search_path = public, private as $$
declare
  s subscriptions; p plans; inv invoices; v_code text; amount integer; ps timestamptz; renewal boolean;
begin
  select * into s from subscriptions where tenant_id = t for update;
  if not found then raise exception 'No subscription for this business'; end if;
  if s.state = 'cancelled' then raise exception 'This subscription is cancelled'; end if;

  v_code := coalesce(s.pending_plan_code, s.plan_code);
  select * into p from plans where plans.code = v_code;
  amount := case s.interval when 'year' then p.price_year_kes else p.price_month_kes end;
  renewal := s.state in ('active', 'grace') and s.current_period_end is not null;
  ps := case when renewal then s.current_period_end else now() end;

  select * into inv from invoices
  where tenant_id = t and state = 'open' and plan_code = v_code and interval = s.interval and amount_kes = amount
    and (not renewal or period_start = ps)
  order by created_at desc limit 1;
  if found then return inv; end if;

  update invoices set state = 'void' where tenant_id = t and state = 'open';
  insert into invoices (tenant_id, subscription_id, plan_code, interval, amount_kes, description,
                        period_start, period_end, due_at)
  values (t, s.id, v_code, s.interval, amount,
          p.name || ' plan, ' || case s.interval when 'year' then 'yearly' else 'monthly' end,
          ps, ps + private.billing_interval(s.interval), case when renewal then ps else now() end)
  returning * into inv;
  return inv;
end $$;
