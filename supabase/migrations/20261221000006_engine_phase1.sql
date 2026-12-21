-- Phase 1 engine: message type, scheduler authentication, staff lookup by handover code

alter table messages add column msg_type text not null default 'text';

-- Random scheduler secret kept in Vault. Never displayed; compared only inside the database.
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'scheduler_secret', 'pg_cron -> scheduler auth');

create or replace function public.check_scheduler_secret(s text) returns boolean
language sql stable security definer set search_path = public, vault as $$
  select coalesce((select decrypted_secret = s from vault.decrypted_secrets where name = 'scheduler_secret'), false);
$$;
revoke execute on function public.check_scheduler_secret(text) from public, anon, authenticated;
grant execute on function public.check_scheduler_secret(text) to service_role;

-- Every minute: call the scheduler route of the wa-inbound function
select cron.schedule('scheduler-tick', '* * * * *', $$
  select net.http_post(
    url := 'https://axegpixvwbtcfiluajtr.supabase.co/functions/v1/wa-inbound/scheduler',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Scheduler-Secret', (select decrypted_secret from vault.decrypted_secrets where name = 'scheduler_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000);
$$);
