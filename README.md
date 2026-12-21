# JUZA SaaS

WhatsApp chatbots and an ad lead accelerator for Kenyan SMEs, by Creatives Software.

- **Chatbots:** Soko (KES 1,500/month), Biashara (KES 3,500), Wekeza (KES 7,500)
- **Ad Lead Accelerator** for real estate and car yards: Accelerator (KES 6,000), Accelerator Pro (KES 12,000)

Clients sign up, pay, link their WhatsApp number by QR code, set up their bot and go live on their own.

## How it's built

| Part | Tool |
|---|---|
| Database, logins, server code, queues, scheduler | Supabase (Postgres, Auth, Edge Functions, pgmq, pg_cron) |
| Client dashboard, setup wizard, admin | Next.js on Vercel (`web/`) |
| WhatsApp | Reawap (QR-linked numbers) |
| AI replies | Groq |
| Subscription payments | Paystack (M-Pesa and card) |

Product scope: [`docs/product-and-feature-lock-v1.0.pdf`](docs/product-and-feature-lock-v1.0.pdf)

## Database

27 tables, every tenant's data walled off with row-level security. Tier limits (for example Soko's 20 questions) are enforced inside the database.

Apply the migrations in `supabase/migrations/` in order, then run `supabase/tests/rls_and_limits.sql`. Every row should show `ok = true`.

## Status

- [x] Phase 0: database live on Supabase, isolation and limit tests passing
- [x] Phase 0: `wa-inbound` deployed (signature check, storage, queue, bot replies); 12 unit tests passing
- [ ] Phase 0: first live message in and bot reply out on the test number
- [ ] Phase 1: Soko and billing
- [ ] Phase 2: Biashara and Wekeza
- [ ] Phase 3: Ad Lead Accelerator
- [ ] Phase 4: Extras
