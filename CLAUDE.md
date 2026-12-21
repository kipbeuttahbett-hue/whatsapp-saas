# JUZA SaaS (Creatives Software)

Self-serve, multi-tenant WhatsApp SaaS for Kenyan SMEs. 3 chatbot tiers (Soko, Biashara, Wekeza) and 2 Ad Lead Accelerator tiers (real estate, car yards).

Source of truth:
- Product and feature lock: `docs/product-and-feature-lock-v1.0.pdf` (agreed 21 Dec 2026). Anything not in it is out of scope unless Bett agrees.
- System and database design: https://claude.ai/artifact/SpuaXLyQPCmvkH7pVLn1DS

## Stack
- Supabase project **JUZA SAAS** (`axegpixvwbtcfiluajtr`, eu-central-1): Postgres, Auth, Edge Functions (Deno/TypeScript), pgmq queues, pg_cron, Vault.
- Dashboard: Next.js (App Router) + TypeScript + Tailwind + `@supabase/ssr`, in `web/`, hosted on Vercel project `juza` (https://juza-seven.vercel.app, functions in fra1). Pushing to `main` deploys.
- WhatsApp: Reawap (QR-linked numbers), https://reawap.com/docs. Account key in Edge Function secrets; one Reawap number per channel (`channels.provider_channel_id` = Reawap `numberId`).
- AI: Groq `openai/gpt-oss-120b`. Payments: Paystack (M-Pesa + card); M-Pesa Daraja later.
- No n8n in the product (licence). n8n only for Bett's internal admin, if at all.

## Rules
- Every tenant-owned table has `tenant_id` and RLS. Never add a table without both.
- RLS helpers live in schema `private` (`private.has_role`, `private.is_platform_admin`, `private.plan_limit`), not exposed by the API.
- Server-only functions (`bump_usage`, `next_staff`, `claim_jobs`) are revoked from `anon` and `authenticated`. Keep it that way.
- Schema changes only as new files in `supabase/migrations/` (timestamped). Never edit an applied migration. Apply to the dev project, run `supabase/tests/rls_and_limits.sql`, check advisors, then commit.
- Plan limits come from `plans.limits` JSON; never hard-code a tier in code. `-1` = unlimited.
- Webhooks: verify signatures, store raw events in `webhook_events`, de-duplicate on provider IDs, return 2xx fast and do the work from the queue.
- Menus are numbered text ("Reply 1, 2 or 3"); Reawap has no buttons.
- Outbound sends: respect `channels.sends_per_minute`, Reawap's 60 requests/min per key, and use `Idempotency-Key`.
- No bulk or broadcast sending (ban risk on QR-linked numbers).
- Secrets only in Supabase secrets or Vault. Never in code, migrations, or the web app (the web app only gets the publishable key).
- Plain English in all client-facing text; English and Swahili for bot defaults.

## Layout
- `supabase/migrations/` database, in order
- `supabase/tests/` SQL tests (run in one transaction, roll back)
- `supabase/functions/wa-inbound/` the core Edge Function. Routes: `POST /` Reawap webhook; `POST /scheduler` every-minute pg_cron tick (auth: `X-Scheduler-Secret`, checked by `check_scheduler_secret()` against Vault). `POST /connect/start|status|unlink` WhatsApp linking for the dashboard (auth: the user's access token; owner only; `start` needs an active or grace subscription). Job handlers live in the `JOBS` map in `index.ts` (`handover_timeout` in `followup.ts`: remind staff, then pass on if the plan has `staff_escalation`, else tell the owner). Run `deno test` in that folder before every deploy.
- `supabase/functions/billing/` Paystack payments. Routes: `POST /checkout` and `/verify` (user token), `POST /paystack` (webhook; `Paystack-Signature` with `PAYSTACK_WEBHOOK_SECRET`, or legacy `X-Paystack-Signature` with `PAYSTACK_SECRET_KEY`), `POST /tick` (hourly pg_cron, `X-Scheduler-Secret`). All money logic is in SQL: `open_invoice`, `apply_payment` (idempotent on gateway+ref), `billing_tick` (renewal invoice 3 days ahead, 3-day grace, pause, saved-card charges), `admin_mark_paid`. Saved card codes live in Vault only. Owner notices go on WhatsApp from `PLATFORM_NUMBER_ID`. Test: `supabase/tests/billing.sql`.
- `supabase/functions/assist/` `POST /suggest-faqs` (user token): "describe your business" to draft Q&As via Groq (`GROQ_API_KEY`), template fallback without a key; 20 requests per business per day.
- Admin: `profiles.is_platform_admin` (set by SQL only; users can update only `full_name`, `phone_e164`). Owners can update only listed tenant columns; `suspended_at` is admin-only via `admin_suspend`. Plan changes via `change_plan` (upgrade = pay now, downgrade = next renewal), `cancel_subscription`, `resume_subscription`, `hand_back_to_bot`. Test: `supabase/tests/plans_and_admin.sql`.
- Phase 2 engine files in `wa-inbound/`: `flows.ts` (lead questions, answer parsing incl. "8k"/"elfu", scoring hot ≥70 / warm ≥40, booking slots in Nairobi time), `ai.ts` (Groq reply, JSON `{reply, handover}`, counted against `ai_replies`; no key = normal replies), `owner.ts` (`tellOwner`: from `PLATFORM_NUMBER_ID`, else a tenant number), `jobs.ts` (`follow_up` at 24/72/168 h up to the plan's `follow_ups`, `booking_reminder` 24 h and 2 h, `weekly_report`). Conversation flow state is in `conversations.flow_state`. Weekly reports: pg_cron `weekly-reports` Mondays 05:00 UTC → `enqueue_weekly_reports()`. Extra numbers: `connect/start` with `add_new`, limited by `plans.limits.channels`.
- `web/` Next.js 16 dashboard (Cache Components on: session reads go inside `<Suspense>`; `proxy.ts` replaces middleware). Server actions in `web/lib/actions.ts`; privileged steps go through Edge Functions. Admin panel at `/admin`. Public pages: `/`, `/terms`, `/privacy`, `/dpa`
- `docs/` product lock and other documents
