-- Phase 0 engine helpers: test mode, queue wrappers, Q&A matching. Server-only.

-- Test mode: while this list is not empty, the bot only replies to these numbers (E.164, e.g. +2547...)
alter table tenants add column test_numbers text[] not null default '{}';

-- Queue wrappers so Edge Functions can use pgmq through the API with the service key
create or replace function public.queue_send(q text, msg jsonb) returns bigint
language sql security definer set search_path = public, pgmq as $$
  select pgmq.send(q, msg);
$$;

create or replace function public.queue_read(q text, vt integer default 60, qty integer default 10)
returns table (msg_id bigint, read_ct integer, message jsonb)
language sql security definer set search_path = public, pgmq as $$
  select r.msg_id, r.read_ct, r.message from pgmq.read(q, vt, qty) r;
$$;

create or replace function public.queue_delete(q text, id bigint) returns boolean
language sql security definer set search_path = public, pgmq as $$
  select pgmq.delete(q, id);
$$;

-- Best Q&A for a customer's message: keyword hits count double, then full-text rank
create or replace function public.match_faq(t uuid, msg text)
returns table (faq_id uuid, answer_en text, answer_sw text, score real)
language sql stable security definer set search_path = public, extensions as $$
  with q as (
    select lower(coalesce(msg, '')) as m,
           plainto_tsquery('simple', coalesce(msg, '')) as tsq
  )
  select f.id, f.answer_en, f.answer_sw,
         (ts_rank(f.search, q.tsq)
          + 0.5 * (select count(*) from unnest(f.keywords) k where length(k) > 1 and q.m like '%' || lower(k) || '%'))::real as score
  from faqs f, q
  where f.tenant_id = t and f.is_active
    and (f.search @@ q.tsq
         or exists (select 1 from unnest(f.keywords) k where length(k) > 1 and q.m like '%' || lower(k) || '%'))
  order by score desc
  limit 1;
$$;

revoke execute on function public.queue_send(text, jsonb)            from public, anon, authenticated;
revoke execute on function public.queue_read(text, integer, integer) from public, anon, authenticated;
revoke execute on function public.queue_delete(text, bigint)         from public, anon, authenticated;
revoke execute on function public.match_faq(uuid, text)              from public, anon, authenticated;
grant execute on function public.queue_send(text, jsonb)            to service_role;
grant execute on function public.queue_read(text, integer, integer) to service_role;
grant execute on function public.queue_delete(text, bigint)         to service_role;
grant execute on function public.match_faq(uuid, text)              to service_role;
grant execute on function public.bump_usage(uuid, text, integer)    to service_role;
grant execute on function public.next_staff(uuid)                  to service_role;
grant execute on function public.claim_jobs(integer)                to service_role;
