// billing: subscription payments through Paystack (M-Pesa and card), renewals, grace and pause.
// Routes:
//   POST /checkout  user token  {tenant_id, save_card?}  -> {url}   start a Paystack checkout for the open invoice
//   POST /verify    user token  {reference}             -> {result} settle straight after the customer returns
//   POST /paystack  Paystack webhook (signature checked)  -> 200     settles charge.success
//   POST /tick      X-Scheduler-Secret (pg_cron, hourly)            renewals, grace, pause, saved-card charges
// All money changes go through the database functions open_invoice / apply_payment / billing_tick.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { newReference, paystack, type Settlement, toSettlement, verifyWebhook } from "./paystack.ts";
import { MESSAGES, normalizePhone, sendWhatsApp } from "./notify.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
type Row = Record<string, any>;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const env = (k: string) => (Deno.env.get(k) ?? "").trim();
const APP_URL = () => env("APP_URL") || "https://juza-seven.vercel.app";
const later = (p: Promise<unknown>) => { if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(p); else return p; };

function db(): SupabaseClient {
  return createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
}

async function userFrom(sb: SupabaseClient, req: Request) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: { user } } = await sb.auth.getUser(token);
  return user;
}

async function owner(sb: SupabaseClient, tenantId: string): Promise<{ email: string | null; phone: string | null; name: string }> {
  const { data: t } = await sb.from("tenants").select("name").eq("id", tenantId).single();
  const { data: m } = await sb.from("tenant_members").select("user_id").eq("tenant_id", tenantId).eq("role", "owner")
    .order("created_at").limit(1).maybeSingle();
  if (!m) return { email: null, phone: null, name: t?.name ?? "" };
  const [{ data: p }, { data: u }] = await Promise.all([
    sb.from("profiles").select("phone_e164").eq("id", m.user_id).maybeSingle(),
    sb.auth.admin.getUserById(m.user_id),
  ]);
  return { email: u?.user?.email ?? null, phone: normalizePhone(p?.phone_e164 ?? u?.user?.phone ?? null), name: t?.name ?? "" };
}

async function notifyOwner(sb: SupabaseClient, tenantId: string, text: string, key: string) {
  const o = await owner(sb, tenantId);
  if (!o.phone) { console.log("notify skipped: owner has no phone", tenantId); return; }
  const r = await sendWhatsApp(env("REAWAP_API_KEY"), env("PLATFORM_NUMBER_ID"), o.phone, text, key);
  if (!r.ok) console.warn("notify failed", tenantId, r.status, r.error);
}

// ------------------------------------------------------------------ settle one Paystack transaction

async function settle(sb: SupabaseClient, s: Settlement): Promise<string> {
  if (!s.ok) return `skipped: ${s.reason}`;
  const { data: result, error } = await sb.rpc("apply_payment", {
    p_invoice: s.invoiceId, p_gateway: "paystack", p_method: s.method, p_ref: s.reference,
    p_amount: s.amountKes, p_phone: s.phone, p_raw: { reference: s.reference, method: s.method },
  });
  if (error) throw new Error(error.message);
  const { data: inv } = await sb.from("invoices").select("tenant_id, number, period_end, amount_kes").eq("id", s.invoiceId).single();
  if (result === "paid" && inv) {
    if (s.card && s.saveCard) {
      const { error: ce } = await sb.rpc("save_card_auth", { t: inv.tenant_id, code: s.card.code, label: s.card.label });
      if (ce) console.error("save card", ce.message);
    }
    await notifyOwner(sb, inv.tenant_id, MESSAGES.paid(s.amountKes, inv.number, inv.period_end), `paid:${s.reference}`);
  }
  if (result === "underpaid" && inv) {
    await notifyOwner(sb, inv.tenant_id, MESSAGES.underpaid(s.amountKes, inv.amount_kes, APP_URL()), `short:${s.reference}`);
  }
  return String(result);
}

// ------------------------------------------------------------------ routes

async function checkout(req: Request): Promise<Response> {
  const key = env("PAYSTACK_SECRET_KEY");
  if (!key) return json({ error: "Online payment isn't switched on yet. Please contact support to pay." }, 503);
  const sb = db();
  const user = await userFrom(sb, req);
  if (!user) return json({ error: "Please log in again." }, 401);
  let body: Row = {};
  try { body = await req.json(); } catch { /* empty */ }
  const tenantId = String(body.tenant_id ?? "");
  const { data: m } = await sb.from("tenant_members").select("role").eq("tenant_id", tenantId).eq("user_id", user.id).maybeSingle();
  if (!m || !["owner", "manager"].includes(m.role)) return json({ error: "Only the owner or a manager can pay." }, 403);

  const { data: inv, error } = await sb.rpc("open_invoice", { t: tenantId });
  if (error || !inv) return json({ error: error?.message ?? "Could not prepare your invoice." }, 400);
  const reference = newReference(inv.number);
  const init = await paystack(key, "POST", "/transaction/initialize", {
    email: user.email,
    amount: inv.amount_kes * 100,
    currency: "KES",
    reference,
    channels: ["mobile_money", "card"],
    callback_url: `${APP_URL()}/billing/return`,
    metadata: {
      invoice_id: inv.id, tenant_id: tenantId, save_card: body.save_card === true,
      custom_fields: [{ display_name: "Invoice", variable_name: "invoice", value: inv.number }],
    },
  });
  if (init.status >= 300 || !init.body?.data?.authorization_url) {
    console.error("paystack initialize", init.status, init.body?.message);
    return json({ error: "We couldn't open the payment page. Try again in a minute." }, 502);
  }
  return json({ url: init.body.data.authorization_url, reference });
}

async function verify(req: Request): Promise<Response> {
  const key = env("PAYSTACK_SECRET_KEY");
  if (!key) return json({ error: "Online payment isn't switched on yet." }, 503);
  const sb = db();
  if (!(await userFrom(sb, req))) return json({ error: "Please log in again." }, 401);
  let reference = "";
  try { reference = String((await req.json()).reference ?? ""); } catch { /* empty */ }
  if (!/^[A-Z0-9-]{6,80}$/i.test(reference)) return json({ error: "Unknown payment." }, 400);
  const v = await paystack(key, "GET", `/transaction/verify/${encodeURIComponent(reference)}`);
  const tx = v.body?.data;
  if (!tx) return json({ result: "unknown" });
  if (tx.status !== "success") return json({ result: tx.status ?? "pending" }); // abandoned, failed, ongoing, pending
  try {
    return json({ result: await settle(sb, toSettlement(tx)) });
  } catch (e) {
    console.error("verify settle", reference, (e as Error).message);
    return json({ error: "We received your payment but couldn't update your account yet. It will update within a few minutes." }, 500);
  }
}

async function webhook(req: Request): Promise<Response> {
  const raw = await req.text();
  const ok = await verifyWebhook(raw,
    { modern: req.headers.get("Paystack-Signature"), legacy: req.headers.get("X-Paystack-Signature") },
    { signing: env("PAYSTACK_WEBHOOK_SECRET"), secretKey: env("PAYSTACK_SECRET_KEY") });
  if (!ok) { console.warn("paystack signature failed"); return json({ error: "bad signature" }, 401); }
  let evt: Row;
  try { evt = JSON.parse(raw); } catch { return json({ error: "bad json" }, 400); }

  const sb = db();
  const ref = `${evt.event}:${evt.data?.id ?? evt.data?.reference ?? crypto.randomUUID()}`;
  const { data: stored, error } = await sb.from("webhook_events").upsert(
    { source: "paystack", event_ref: ref, payload: evt },
    { onConflict: "source,event_ref", ignoreDuplicates: true },
  ).select("id");
  if (error) return json({ error: "store failed" }, 500);
  if (!stored?.length) return json({ ok: true, duplicate: true });

  const work = (async () => {
    let note: string | null = null;
    try {
      if (evt.event === "charge.success") {
        // Trust the API, not the webhook body: re-read the transaction before recording money
        const v = await paystack(env("PAYSTACK_SECRET_KEY"), "GET", `/transaction/verify/${encodeURIComponent(evt.data.reference)}`);
        note = await settle(sb, toSettlement(v.body?.data ?? {}));
      } else note = "ignored";
    } catch (e) {
      note = `error: ${(e as Error).message}`;
      console.error("paystack webhook", ref, note);
    }
    await sb.from("webhook_events").update({ processed: !note?.startsWith("error"), error: note }).eq("id", stored[0].id);
  })();
  later(work);
  return json({ ok: true });
}

async function tick(req: Request): Promise<Response> {
  const sb = db();
  const { data: okSecret } = await sb.rpc("check_scheduler_secret", { s: req.headers.get("X-Scheduler-Secret") ?? "" });
  if (okSecret !== true) return json({ error: "unauthorized" }, 401);
  const { data: events, error } = await sb.rpc("billing_tick");
  if (error) { console.error("billing_tick", error.message); return json({ error: error.message }, 500); }

  const key = env("PAYSTACK_SECRET_KEY");
  const done: string[] = [];
  for (const e of (events ?? []) as Row[]) {
    try {
      const { data: sub } = await sb.from("subscriptions").select("auto_renew_card, card_label, plans!subscriptions_plan_code_fkey(name)")
        .eq("tenant_id", e.tenant_id).single();
      const { data: inv } = await sb.from("invoices").select("id, number, amount_kes, due_at").eq("tenant_id", e.tenant_id)
        .eq("state", "open").order("created_at", { ascending: false }).limit(1).maybeSingle();
      const plan = (sub as Row)?.plans?.name ?? "JUZA";
      const link = `${APP_URL()}/dashboard/billing`;
      if (e.type === "invoice_created") {
        await notifyOwner(sb, e.tenant_id, MESSAGES.renewal(plan, e.amount, e.due_at, sub?.auto_renew_card ? sub.card_label : null, link), `inv:${e.invoice_id}`);
      } else if (e.type === "grace") {
        await notifyOwner(sb, e.tenant_id, MESSAGES.grace(inv?.amount_kes ?? 0, e.grace_ends_at, link), `grace:${e.tenant_id}:${e.grace_ends_at}`);
      } else if (e.type === "paused") {
        await notifyOwner(sb, e.tenant_id, MESSAGES.paused(link), `paused:${e.tenant_id}:${new Date().toISOString().slice(0, 10)}`);
      } else if (e.type === "charge_card" && key) {
        const { data: code } = await sb.rpc("card_auth_code", { t: e.tenant_id });
        const o = await owner(sb, e.tenant_id);
        const { data: full } = await sb.from("invoices").select("number").eq("id", e.invoice_id).single();
        if (code && o.email && full) {
          const r = await paystack(key, "POST", "/transaction/charge_authorization", {
            email: o.email, amount: e.amount * 100, currency: "KES", authorization_code: code,
            reference: newReference(full.number), metadata: { invoice_id: e.invoice_id, tenant_id: e.tenant_id },
          });
          const tx = r.body?.data;
          if (tx?.status === "success") await settle(sb, toSettlement(tx));
          else {
            console.warn("card charge not completed", e.tenant_id, tx?.status, tx?.gateway_response);
            await notifyOwner(sb, e.tenant_id, MESSAGES.cardFailed(e.amount, link), `cardfail:${e.invoice_id}:${new Date().toISOString().slice(0, 10)}`);
          }
        }
      }
      done.push(e.type);
    } catch (err) {
      console.error("tick event", e.type, e.tenant_id, (err as Error).message);
    }
  }
  return json({ ok: true, events: done });
}

Deno.serve(async (req) => {
  const path = new URL(req.url).pathname;
  if (req.method !== "POST") return json({ ok: true, service: "billing" }, req.method === "GET" ? 200 : 405);
  if (path.endsWith("/checkout")) return checkout(req);
  if (path.endsWith("/verify")) return verify(req);
  if (path.endsWith("/paystack")) return webhook(req);
  if (path.endsWith("/tick")) return tick(req);
  return json({ error: "not found" }, 404);
});
