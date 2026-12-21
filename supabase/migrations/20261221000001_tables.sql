-- =====================================================================
-- WhatsApp SaaS (Creatives Software) - database schema v1.0
-- Target: Supabase (Postgres 15+). Run once on a new project.
-- Multi-tenant: every tenant-owned table has tenant_id + row-level security.
-- Edge Functions use the service role key and bypass RLS.
-- =====================================================================

create extension if not exists pgcrypto;
create extension if not exists pg_trgm;
create extension if not exists pgmq;      -- message queues (Supabase Queues)
create extension if not exists pg_cron;   -- scheduler tick
create extension if not exists pg_net;    -- HTTP calls from cron to Edge Functions

-- ---------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------
create type industry_kind      as enum ('general', 'real_estate', 'car_yard');
create type member_role        as enum ('owner', 'manager', 'viewer');
create type product_kind       as enum ('chatbot', 'accelerator');
create type billing_interval   as enum ('month', 'year');
create type subscription_state as enum ('pending_payment', 'active', 'grace', 'paused', 'cancelled');
create type invoice_state      as enum ('open', 'paid', 'void');
create type payment_state      as enum ('pending', 'succeeded', 'failed');
create type channel_provider   as enum ('reawap', 'meta', 'twilio');
create type channel_state      as enum ('connecting', 'connected', 'disconnected', 'removed');
create type conversation_state as enum ('bot', 'in_flow', 'handed_over', 'closed');
create type msg_direction      as enum ('in', 'out');
create type msg_sender         as enum ('contact', 'bot', 'ai', 'system', 'staff');
create type msg_status         as enum ('received', 'queued', 'sent', 'delivered', 'read', 'failed');
create type menu_action        as enum ('answer', 'faq', 'flow', 'handover');
create type flow_kind          as enum ('lead_capture', 'qualification', 'booking');
create type answer_kind        as enum ('text', 'number', 'choice', 'phone', 'date');
create type lead_temp          as enum ('hot', 'warm', 'cold');
create type lead_state         as enum ('new', 'handed_over', 'accepted', 'won', 'lost');
create type handover_state     as enum ('assigned', 'accepted', 'reassigned', 'escalated', 'done');
create type booking_kind       as enum ('appointment', 'viewing', 'test_drive');
create type booking_state      as enum ('requested', 'confirmed', 'cancelled', 'completed', 'no_show');
create type job_kind           as enum ('follow_up', 'booking_reminder', 'handover_timeout',
                                        'invoice_create', 'billing_reminder', 'grace_check',
                                        'weekly_report', 'ai_cap_notice');
create type job_state          as enum ('pending', 'running', 'done', 'failed', 'cancelled');
create type campaign_state     as enum ('draft', 'active', 'paused', 'ended');
create type mpesa_mode         as enum ('off', 'instructions', 'stk');

-- ---------------------------------------------------------------------
-- People and tenants
-- ---------------------------------------------------------------------
create table profiles (
  id                uuid primary key references auth.users(id) on delete cascade,
  full_name         text not null,
  phone_e164        text,
  is_platform_admin boolean not null default false,
  created_at        timestamptz not null default now()
);

create table tenants (
  id               uuid primary key default gen_random_uuid(),
  name             text not null,
  slug             text not null unique,
  industry         industry_kind not null default 'general',
  location         text,
  default_language text not null default 'en' check (default_language in ('en', 'sw')),
  timezone         text not null default 'Africa/Nairobi',
  -- {"mon":[["08:00","18:00"]], ..., "sun":[]}
  business_hours   jsonb not null default '{}'::jsonb,
  setup_step       smallint not null default 1,      -- wizard progress 1..8
  is_live          boolean not null default false,   -- owner switched the bot on
  created_by       uuid references auth.users(id),
  created_at       timestamptz not null default now()
);

create table tenant_members (
  tenant_id  uuid not null references tenants(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  role       member_role not null default 'owner',
  created_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);
create index on tenant_members (user_id);

-- ---------------------------------------------------------------------
-- Plans, subscriptions, invoices, payments
-- ---------------------------------------------------------------------
create table plans (
  code              text primary key,                 -- soko, biashara, wekeza, accelerator, accelerator_pro
  product           product_kind not null,
  name              text not null,
  price_month_kes   integer not null,
  price_year_kes    integer not null,                 -- 10 x monthly
  limits            jsonb not null,                   -- see seed below
  is_active         boolean not null default true,
  sort_order        smallint not null default 0
);

create table subscriptions (
  id                     uuid primary key default gen_random_uuid(),
  tenant_id              uuid not null unique references tenants(id) on delete cascade,
  plan_code              text not null references plans(code),
  interval               billing_interval not null default 'month',
  state                  subscription_state not null default 'pending_payment',
  current_period_start   timestamptz,
  current_period_end     timestamptz,
  grace_ends_at          timestamptz,
  auto_renew_card        boolean not null default false,
  paystack_customer_code text,
  paystack_auth_secret   uuid,                        -- Vault secret id of the card authorization
  pending_plan_code      text references plans(code), -- downgrade at next renewal
  cancelled_at           timestamptz,
  updated_at             timestamptz not null default now()
);

create sequence invoice_seq;
create table invoices (
  id              uuid primary key default gen_random_uuid(),
  number          text not null unique
                  default 'INV-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('invoice_seq')::text, 6, '0'),
  tenant_id       uuid not null references tenants(id) on delete cascade,
  subscription_id uuid not null references subscriptions(id) on delete cascade,
  plan_code       text not null references plans(code),
  interval        billing_interval not null,
  amount_kes      integer not null check (amount_kes >= 0),
  description     text not null,
  period_start    timestamptz not null,
  period_end      timestamptz not null,
  state           invoice_state not null default 'open',
  due_at          timestamptz not null,
  paid_at         timestamptz,
  created_at      timestamptz not null default now()
);
create index on invoices (tenant_id, created_at desc);
create index on invoices (state, due_at);

create table payments (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete cascade,
  invoice_id    uuid references invoices(id),
  gateway       text not null check (gateway in ('paystack', 'mpesa_c2b', 'manual')),
  method        text not null check (method in ('mpesa', 'card', 'bank', 'other')),
  amount_kes    integer not null,
  gateway_ref   text not null,                        -- Paystack reference or M-Pesa receipt
  payer_phone   text,
  state         payment_state not null default 'pending',
  raw           jsonb,
  created_at    timestamptz not null default now(),
  unique (gateway, gateway_ref)                       -- webhook retries never double-pay
);
create index on payments (tenant_id, created_at desc);

-- ---------------------------------------------------------------------
-- WhatsApp channels and staff
-- ---------------------------------------------------------------------
create table channels (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references tenants(id) on delete cascade,
  provider            channel_provider not null default 'reawap',
  provider_channel_id text,                           -- Reawap instance / Meta phone_number_id / Twilio sender
  phone_e164          text,
  display_name        text,
  state               channel_state not null default 'connecting',
  credentials_secret  uuid,                           -- Vault secret id
  sends_per_minute    smallint not null default 20,   -- ban protection
  last_seen_at        timestamptz,
  connected_at        timestamptz,
  created_at          timestamptz not null default now(),
  unique (provider, provider_channel_id)
);
create index on channels (tenant_id);

create table staff (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references tenants(id) on delete cascade,
  name             text not null,
  phone_e164       text not null,
  is_active        boolean not null default true,
  last_assigned_at timestamptz not null default 'epoch',
  created_at       timestamptz not null default now(),
  unique (tenant_id, phone_e164)
);

-- ---------------------------------------------------------------------
-- Bot content
-- ---------------------------------------------------------------------
create table bot_settings (
  tenant_id          uuid primary key references tenants(id) on delete cascade,
  welcome_en         text not null default '',
  welcome_sw         text not null default '',
  consent_en         text not null default '',
  consent_sw         text not null default '',
  away_en            text not null default '',
  away_sw            text not null default '',
  fallback_en        text not null default '',
  fallback_sw        text not null default '',
  ai_enabled         boolean not null default false,
  handover_keywords  text[] not null default array['agent','human','mtu','call me','nipigie'],
  handover_pause_hrs smallint not null default 48,
  match_threshold    real not null default 0.35,
  booking_slots      jsonb not null default '{}'::jsonb,  -- {"mon":["09:00","11:00"],...}
  slot_minutes       smallint not null default 60,
  mpesa_mode         mpesa_mode not null default 'off',
  mpesa_shortcode    text,                                -- client's Till or Paybill
  mpesa_is_till      boolean not null default true,
  mpesa_secret       uuid,                                -- Vault: client's Daraja keys (stk mode)
  updated_at         timestamptz not null default now()
);

create or replace function faq_search_doc(q text, kw text[]) returns tsvector
language sql immutable as $$
  select to_tsvector('simple', coalesce(q, '') || ' ' || coalesce(array_to_string(kw, ' '), ''));
$$;

create table faqs (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete cascade,
  question    text not null,
  answer_en   text not null,
  answer_sw   text,
  keywords    text[] not null default '{}',
  is_active   boolean not null default true,
  sort_order  smallint not null default 0,
  search      tsvector generated always as (faq_search_doc(question, keywords)) stored,
  created_at  timestamptz not null default now()
);
create index on faqs using gin (search);
create index on faqs (tenant_id);

create table flows (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete cascade,
  name        text not null,
  kind        flow_kind not null,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);
create index on flows (tenant_id);

create table flow_questions (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete cascade,
  flow_id     uuid not null references flows(id) on delete cascade,
  position    smallint not null,
  field_key   text not null,                          -- budget, area, make ...
  prompt_en   text not null,
  prompt_sw   text,
  answer_type answer_kind not null default 'text',
  -- choice: [{"label":"Cash","points":30},...]; number: [{"min":0,"max":3000000,"points":10},...]
  options     jsonb not null default '[]'::jsonb,
  is_required boolean not null default true,
  unique (flow_id, position)
);

create table menu_items (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete cascade,
  position    smallint not null check (position between 1 and 9),
  label_en    text not null,
  label_sw    text,
  action      menu_action not null,
  answer_en   text,
  answer_sw   text,
  faq_id      uuid references faqs(id) on delete set null,
  flow_id     uuid references flows(id) on delete set null,
  unique (tenant_id, position)
);

create table campaigns (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenants(id) on delete cascade,
  code              text not null,                    -- RE-102, CY-007
  name              text not null,
  state             campaign_state not null default 'draft',
  -- real estate: {"price":..., "location":..., "bedrooms":..., "type":"rent|sale"}
  -- car yard:    {"make":..., "model":..., "year":..., "price":..., "mileage_km":...}
  details           jsonb not null default '{}'::jsonb,
  flow_id           uuid references flows(id) on delete set null,
  prefilled_message text not null,
  hot_threshold     smallint not null default 70,
  warm_threshold    smallint not null default 40,
  ad_spend_kes      integer not null default 0,
  starts_on         date,
  ends_on           date,
  created_at        timestamptz not null default now(),
  unique (tenant_id, code)
);

-- ---------------------------------------------------------------------
-- Contacts, conversations, messages
-- ---------------------------------------------------------------------
create table contacts (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete cascade,
  phone_e164    text not null,
  name          text,
  language      text not null default 'en' check (language in ('en', 'sw')),
  consent_at    timestamptz,
  opted_out_at  timestamptz,
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  unique (tenant_id, phone_e164)
);

create table conversations (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete cascade,
  channel_id      uuid not null references channels(id) on delete cascade,
  contact_id      uuid not null references contacts(id) on delete cascade,
  state           conversation_state not null default 'bot',
  campaign_id     uuid references campaigns(id) on delete set null,
  -- {"flow_id":..., "position":3, "answers":{"budget":"5m"}, "last_menu":true}
  flow_state      jsonb not null default '{}'::jsonb,
  paused_until    timestamptz,
  last_inbound_at timestamptz,
  created_at      timestamptz not null default now(),
  unique (channel_id, contact_id)                    -- one running thread per contact per number
);
create index on conversations (tenant_id, last_inbound_at desc);

create table messages (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references tenants(id) on delete cascade,
  channel_id          uuid not null references channels(id) on delete cascade,
  conversation_id     uuid not null references conversations(id) on delete cascade,
  direction           msg_direction not null,
  sender              msg_sender not null,
  body                text,
  media_url           text,
  provider_message_id text,
  status              msg_status not null,
  error               text,
  created_at          timestamptz not null default now(),
  unique (channel_id, provider_message_id)           -- de-duplicates webhook retries
);
create index on messages (conversation_id, created_at);
create index on messages (tenant_id, created_at desc);

-- ---------------------------------------------------------------------
-- Leads, handovers, bookings, chat payments
-- ---------------------------------------------------------------------
create table leads (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete cascade,
  contact_id      uuid not null references contacts(id) on delete cascade,
  conversation_id uuid references conversations(id) on delete set null,
  campaign_id     uuid references campaigns(id) on delete set null,
  answers         jsonb not null default '{}'::jsonb,
  score           smallint not null default 0,
  temperature     lead_temp,
  state           lead_state not null default 'new',
  outcome_note    text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index on leads (tenant_id, created_at desc);
create index on leads (campaign_id);

create table handovers (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete cascade,
  conversation_id uuid not null references conversations(id) on delete cascade,
  lead_id         uuid references leads(id) on delete set null,
  staff_id        uuid references staff(id) on delete set null,
  ref_code        text not null,                      -- 4-digit code staff reply with: ACCEPT 4821
  reason          text not null,                      -- flow_done, keyword, ai_low_confidence, ...
  summary         text not null,
  state           handover_state not null default 'assigned',
  assigned_at     timestamptz not null default now(),
  accepted_at     timestamptz,
  done_at         timestamptz,
  escalated_at    timestamptz
);
create index on handovers (tenant_id, state);
create index on handovers (staff_id, ref_code);

create table bookings (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete cascade,
  contact_id  uuid not null references contacts(id) on delete cascade,
  lead_id     uuid references leads(id) on delete set null,
  campaign_id uuid references campaigns(id) on delete set null,
  kind        booking_kind not null,
  starts_at   timestamptz not null,
  ends_at     timestamptz not null,
  state       booking_state not null default 'requested',
  note        text,
  created_at  timestamptz not null default now()
);
create index on bookings (tenant_id, starts_at);

create table chat_payments (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete cascade,
  conversation_id uuid references conversations(id) on delete set null,
  contact_id      uuid references contacts(id) on delete set null,
  amount_kes      integer not null,
  account_ref     text,
  checkout_id     text unique,                        -- Daraja CheckoutRequestID
  mpesa_receipt   text unique,
  state           payment_state not null default 'pending',
  created_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Scheduler, usage, integrations, audit
-- ---------------------------------------------------------------------
create table scheduled_jobs (
  id         bigserial primary key,
  tenant_id  uuid references tenants(id) on delete cascade,  -- null = platform job
  kind       job_kind not null,
  run_at     timestamptz not null,
  payload    jsonb not null default '{}'::jsonb,
  state      job_state not null default 'pending',
  attempts   smallint not null default 0,
  last_error text,
  dedupe_key text unique,                             -- e.g. followup:<conversation>:1
  created_at timestamptz not null default now()
);
create index on scheduled_jobs (state, run_at);

create table usage_counters (
  tenant_id     uuid not null references tenants(id) on delete cascade,
  month         date not null,                         -- first day of the month
  conversations integer not null default 0,
  messages_in   integer not null default 0,
  messages_out  integer not null default 0,
  ai_replies    integer not null default 0,
  handovers     integer not null default 0,
  primary key (tenant_id, month)
);

create table integrations (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete cascade,
  kind       text not null check (kind in ('google_sheets')),
  config     jsonb not null default '{}'::jsonb,
  secret     uuid,                                     -- Vault
  is_active  boolean not null default true,
  unique (tenant_id, kind)
);

create table audit_log (
  id         bigserial primary key,
  tenant_id  uuid references tenants(id) on delete set null,
  actor_id   uuid references auth.users(id),
  action     text not null,                            -- plan.changed, invoice.marked_paid, staff.removed ...
  entity     text not null,
  entity_id  text,
  data       jsonb,
  created_at timestamptz not null default now()
);
create index on audit_log (tenant_id, created_at desc);

create table webhook_events (
  id          bigserial primary key,
  source      text not null,                           -- reawap, paystack, mpesa
  event_ref   text,
  payload     jsonb not null,
  processed   boolean not null default false,
  error       text,
  received_at timestamptz not null default now(),
  unique (source, event_ref)
);

