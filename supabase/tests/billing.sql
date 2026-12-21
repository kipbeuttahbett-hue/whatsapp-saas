-- Billing lifecycle: first invoice, payment, duplicate webhook, short payment, renewal, grace, pause, reactivation.
-- One transaction, rolled back. Every row must show ok = true.
begin;
create temp table results(test text, ok boolean) on commit drop;
grant all on results to authenticated, anon;
insert into auth.users (id, instance_id, aud, role, email) values
 ('33333333-3333-3333-3333-333333333333','00000000-0000-0000-0000-000000000000','authenticated','authenticated','billing-a@test.local'),
 ('44444444-4444-4444-4444-444444444444','00000000-0000-0000-0000-000000000000','authenticated','authenticated','billing-b@test.local');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', true);
select set_config('test.t', create_tenant('Kiboko Motors','car_yard','soko')::text, true);
do $$ begin
  perform open_invoice(current_setting('test.t')::uuid);
  insert into results values ('owner cannot create invoices directly', false);
exception when others then insert into results values ('owner cannot create invoices directly', true); end $$;
do $$ begin
  perform apply_payment(gen_random_uuid(), 'paystack', 'card', 'x', 1);
  insert into results values ('owner cannot record payments', false);
exception when others then insert into results values ('owner cannot record payments', true); end $$;
do $$ begin
  perform admin_mark_paid(gen_random_uuid(), 'ref');
  insert into results values ('owner cannot mark invoices paid', false);
exception when others then insert into results values ('owner cannot mark invoices paid', true); end $$;

reset role;  -- the Edge Function runs as service_role; the test runs as the database owner
select set_config('test.i1', (open_invoice(current_setting('test.t')::uuid)).id::text, true);
insert into results select 'first invoice is KES 1,500',
  (select amount_kes = 1500 and state = 'open' from invoices where id = current_setting('test.i1')::uuid);
insert into results select 'asking again returns the same invoice',
  (open_invoice(current_setting('test.t')::uuid)).id = current_setting('test.i1')::uuid;

insert into results select 'short payment is refused',
  apply_payment(current_setting('test.i1')::uuid, 'paystack', 'mpesa', 'PS-SHORT', 1000) = 'underpaid';
insert into results select 'short payment leaves account unpaid',
  (select state = 'pending_payment' from subscriptions where tenant_id = current_setting('test.t')::uuid);

insert into results select 'full payment marks it paid',
  apply_payment(current_setting('test.i1')::uuid, 'paystack', 'mpesa', 'PS-1', 1500, '+254700000001') = 'paid';
insert into results select 'webhook retry is ignored',
  apply_payment(current_setting('test.i1')::uuid, 'paystack', 'mpesa', 'PS-1', 1500) = 'duplicate';
insert into results select 'one succeeded payment for PS-1',
  (select count(*) = 1 from payments where gateway_ref = 'PS-1');
insert into results select 'subscription active for one month',
  (select state = 'active' and current_period_end between now() + interval '27 days' and now() + interval '32 days'
   from subscriptions where tenant_id = current_setting('test.t')::uuid);

-- Move the period end to 2 days from now: the tick creates the renewal invoice
update subscriptions set current_period_end = now() + interval '2 days' where tenant_id = current_setting('test.t')::uuid;
select set_config('test.ev', billing_tick()::text, true);
insert into results select 'tick creates renewal invoice',
  current_setting('test.ev')::jsonb @> jsonb_build_array(jsonb_build_object('type','invoice_created','tenant_id',current_setting('test.t')));
insert into results select 'second tick creates nothing new for it',
  not (billing_tick() @> jsonb_build_array(jsonb_build_object('type','invoice_created','tenant_id',current_setting('test.t'))));

-- Period ends unpaid: grace, then pause
update subscriptions set current_period_end = now() - interval '1 hour' where tenant_id = current_setting('test.t')::uuid;
update invoices set period_start = now() - interval '1 hour' where tenant_id = current_setting('test.t')::uuid and state = 'open';
insert into results select 'period end starts the 3-day grace',
  billing_tick() @> jsonb_build_array(jsonb_build_object('type','grace','tenant_id',current_setting('test.t')));
insert into results select 'grace ends 3 days after period end',
  (select state = 'grace' and grace_ends_at = current_period_end + interval '3 days' from subscriptions where tenant_id = current_setting('test.t')::uuid);
update subscriptions set grace_ends_at = now() - interval '1 minute' where tenant_id = current_setting('test.t')::uuid;
insert into results select 'grace over pauses the account',
  billing_tick() @> jsonb_build_array(jsonb_build_object('type','paused','tenant_id',current_setting('test.t')));

-- Paying while paused starts a fresh period today
select set_config('test.i2', (open_invoice(current_setting('test.t')::uuid)).id::text, true);
insert into results select 'paused account pays again',
  apply_payment(current_setting('test.i2')::uuid, 'paystack', 'card', 'PS-2', 1500) = 'paid';
insert into results select 'reactivated from today',
  (select state = 'active' and current_period_start > now() - interval '1 minute' and grace_ends_at is null
   from subscriptions where tenant_id = current_setting('test.t')::uuid);
insert into results select 'no open invoices left',
  (select count(*) = 0 from invoices where tenant_id = current_setting('test.t')::uuid and state = 'open');

-- Another owner sees none of these invoices
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', true);
insert into results select 'other owner sees 0 invoices', (select count(*) = 0 from invoices);
insert into results select 'other owner sees 0 payments', (select count(*) = 0 from payments);
reset role;

select * from results order by ok, test;
rollback;
