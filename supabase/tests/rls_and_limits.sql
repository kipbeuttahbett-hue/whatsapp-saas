-- Tenant isolation and tier-limit tests.
-- Runs in one transaction and leaves nothing behind (temp table, rolled-back inserts).
-- Run in the Supabase SQL editor or through the Supabase connector. Every row must show ok = true.
begin;
create temp table results(test text, ok boolean) on commit drop;
grant all on results to authenticated, anon;
insert into auth.users (id, instance_id, aud, role, email) values
 ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000000','authenticated','authenticated','owner-a@test.local'),
 ('22222222-2222-2222-2222-222222222222','00000000-0000-0000-0000-000000000000','authenticated','authenticated','owner-b@test.local');

-- Owner A creates a Soko business and fills the 20-question limit
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
select set_config('test.ta', create_tenant('Sparkle Homes','real_estate','soko')::text, true);
insert into faqs (tenant_id, question, answer_en) select current_setting('test.ta')::uuid, 'q'||g, 'a' from generate_series(1,20) g;
insert into results select 'owner A sees own tenant', (select count(*) from tenants) = 1;
insert into results select 'owner A sees 20 faqs', (select count(*) from faqs) = 20;
do $$ begin
  insert into faqs (tenant_id, question, answer_en) values (current_setting('test.ta')::uuid, 'q21', 'a');
  insert into results values ('21st faq blocked', false);
exception when others then insert into results values ('21st faq blocked', true); end $$;
do $$ begin
  perform bump_usage(current_setting('test.ta')::uuid, 'ai_replies', 1);
  insert into results values ('bump_usage closed to users', false);
exception when others then insert into results values ('bump_usage closed to users', true); end $$;

-- Owner B must see and change nothing of A's
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into results select 'owner B sees 0 tenants', (select count(*) from tenants) = 0;
insert into results select 'owner B sees 0 faqs', (select count(*) from faqs) = 0;
do $$ begin
  insert into faqs (tenant_id, question, answer_en) values (current_setting('test.ta')::uuid, 'sneaky', 'a');
  insert into results values ('owner B cannot write to A', false);
exception when others then insert into results values ('owner B cannot write to A', true); end $$;
do $$ begin
  perform remove_card(current_setting('test.ta')::uuid);
  insert into results values ('owner B cannot remove A''s card', false);
exception when others then insert into results values ('owner B cannot remove A''s card', true); end $$;

-- Visitors (not logged in) see prices only
reset role;
set local role anon;
insert into results select 'anon reads 5 plans', (select count(*) from plans) = 5;
insert into results select 'anon sees 0 tenants', (select count(*) from tenants) = 0;
reset role;
select * from results;
rollback;
