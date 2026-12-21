-- Phase 2: AI notes, follow-up texts, lead capture before handover, number names, no double bookings, weekly reports.

alter table public.bot_settings
  add column followup_en text not null default 'Hi! Just checking in: would you still like our help? Reply to carry on where we left off.',
  add column followup_sw text not null default 'Habari! Tunafuatilia tu: bado ungependa msaada wetu? Jibu tuendelee tulipoachia.',
  add column ai_notes text not null default '',                 -- extra facts and tone for AI replies
  add column lead_before_handover boolean not null default true; -- ask lead questions before passing a chat to staff

-- Owners can rename their numbers (e.g. "Westlands branch"); nothing else on channels
create policy "owners rename numbers" on public.channels for update
  using (private.has_role(tenant_id, 'owner')) with check (private.has_role(tenant_id, 'owner'));
revoke update on public.channels from anon, authenticated;
grant update (display_name) on public.channels to authenticated;

-- One booking per slot per business
create unique index bookings_one_per_slot on public.bookings (tenant_id, starts_at) where state in ('requested', 'confirmed');
create index bookings_upcoming on public.bookings (tenant_id, starts_at);
create index leads_recent on public.leads (tenant_id, created_at desc);
create index leads_contact on public.leads (contact_id, created_at desc);

-- Weekly report: every Monday 08:00 Nairobi, one job per eligible business (the scheduler sends it)
create or replace function public.enqueue_weekly_reports() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into scheduled_jobs (tenant_id, kind, run_at, dedupe_key)
  select t.id, 'weekly_report', now(), 'weekly:' || t.id || ':' || to_char(now(), 'IYYY-IW')
  from tenants t
  join subscriptions s on s.tenant_id = t.id
  join plans p on p.code = s.plan_code
  where s.state in ('active', 'grace') and t.suspended_at is null and t.setup_step >= 7
    and coalesce((p.limits ->> 'weekly_report')::boolean, false)
  on conflict (dedupe_key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.enqueue_weekly_reports() from public, anon, authenticated;
grant execute on function public.enqueue_weekly_reports() to service_role;

select cron.schedule('weekly-reports', '0 5 * * 1', $$ select public.enqueue_weekly_reports(); $$);
