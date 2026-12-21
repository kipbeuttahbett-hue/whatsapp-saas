-- Security fixes (profiles, suspension), plan change, cancel and resume. One transaction, rolled back.
begin;
create temp table results(test text, ok boolean) on commit drop;
grant all on results to authenticated, anon;
insert into auth.users (id, instance_id, aud, role, email) values
 ('55555555-5555-5555-5555-555555555555','00000000-0000-0000-0000-000000000000','authenticated','authenticated','plan-a@test.local'),
 ('66666666-6666-6666-6666-666666666666','00000000-0000-0000-0000-000000000000','authenticated','authenticated','plan-b@test.local');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"55555555-5555-5555-5555-555555555555","role":"authenticated"}', true);
select set_config('test.t', create_tenant('Upper Hill Realty','real_estate','soko')::text, true);
do $$ begin
  update profiles set is_platform_admin = true where id = '55555555-5555-5555-5555-555555555555';
  insert into results values ('user cannot make self admin', false);
exception when others then insert into results values ('user cannot make self admin', true); end $$;
do $$ begin
  update profiles set full_name = 'Wanjiku' where id = '55555555-5555-5555-5555-555555555555';
  insert into results values ('user can change own name', true);
exception when others then insert into results values ('user can change own name', false); end $$;
do $$ begin
  update tenants set suspended_at = null where id = current_setting('test.t')::uuid;
  insert into results values ('owner cannot touch suspension', false);
exception when others then insert into results values ('owner cannot touch suspension', true); end $$;
do $$ begin
  perform admin_suspend(current_setting('test.t')::uuid, true, 'x');
  insert into results values ('owner cannot call admin_suspend', false);
exception when others then insert into results values ('owner cannot call admin_suspend', true); end $$;
insert into results select 'unpaid plan change applies at once',
  change_plan(current_setting('test.t')::uuid, 'biashara', 'month') = 'changed';

reset role;
select apply_payment((open_invoice(current_setting('test.t')::uuid)).id, 'manual', 'mpesa', 'T-1', 3500);
insert into results select 'paid biashara is active',
  (select state = 'active' and plan_code = 'biashara' from subscriptions where tenant_id = current_setting('test.t')::uuid);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"55555555-5555-5555-5555-555555555555","role":"authenticated"}', true);
insert into results select 'upgrade asks to pay now', change_plan(current_setting('test.t')::uuid, 'wekeza', 'month') = 'pay_now';
reset role;
insert into results select 'upgrade invoice is the new price',
  (open_invoice(current_setting('test.t')::uuid)).amount_kes = 7500;
select apply_payment((open_invoice(current_setting('test.t')::uuid)).id, 'manual', 'mpesa', 'T-2', 7500);
insert into results select 'upgrade paid switches plan',
  (select plan_code = 'wekeza' and pending_plan_code is null from subscriptions where tenant_id = current_setting('test.t')::uuid);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"55555555-5555-5555-5555-555555555555","role":"authenticated"}', true);
insert into results select 'downgrade waits for renewal', change_plan(current_setting('test.t')::uuid, 'soko', 'year') = 'next_renewal';
insert into results select 'still wekeza until renewal',
  (select plan_code = 'wekeza' and pending_plan_code = 'soko' from subscriptions);
select cancel_subscription(current_setting('test.t')::uuid);
insert into results select 'cancel keeps bot until period end',
  (select state = 'active' and cancelled_at is not null and pending_plan_code is null from subscriptions);

select set_config('request.jwt.claims', '{"sub":"66666666-6666-6666-6666-666666666666","role":"authenticated"}', true);
do $$ begin
  perform change_plan(current_setting('test.t')::uuid, 'soko', 'month');
  insert into results values ('other owner cannot change plan', false);
exception when others then insert into results values ('other owner cannot change plan', true); end $$;
do $$ begin
  perform resume_subscription(current_setting('test.t')::uuid);
  insert into results values ('other owner cannot resume', false);
exception when others then insert into results values ('other owner cannot resume', true); end $$;

reset role;
update subscriptions set current_period_end = now() - interval '1 minute' where tenant_id = current_setting('test.t')::uuid;
insert into results select 'period end after cancel ends quietly',
  billing_tick() @> jsonb_build_array(jsonb_build_object('type','cancelled','tenant_id',current_setting('test.t')));
insert into results select 'no renewal invoice after cancel',
  (select count(*) = 0 from invoices where tenant_id = current_setting('test.t')::uuid and state = 'open');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"55555555-5555-5555-5555-555555555555","role":"authenticated"}', true);
select resume_subscription(current_setting('test.t')::uuid);
insert into results select 'resume asks for payment', (select state = 'pending_payment' from subscriptions);
reset role;

select * from results order by ok, test;
rollback;
