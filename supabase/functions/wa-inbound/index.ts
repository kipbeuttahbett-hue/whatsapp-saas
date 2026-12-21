// wa-inbound: Reawap webhook endpoint.
// Verifies the signature, stores the raw event, saves the message, queues it,
// answers 200 at once, then works the queue in the background.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { parseInbound, type ReawapEvent, verifySignature } from "./reawap.ts";
import { processMessage, RateLimited } from "./engine.ts";
import { normalizePhone } from "./text.ts";
import { handleConnect } from "./connect.ts";
import { handoverTimeout } from "./followup.ts";
import { bookingReminder, followUp, weeklyReport } from "./jobs.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function db(): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
}

const STATUS_MAP: Record<string, string> = {
  "message.sent": "sent", "message.delivered": "delivered", "message.read": "read", "message.failed": "failed",
};

async function handleEvent(sb: SupabaseClient, evt: ReawapEvent): Promise<string> {
  if (evt.type === "message.received") {
    const m = parseInbound(evt);
    if (!m) return "ignored";
    const { data: channel } = await sb.from("channels").select("id, tenant_id")
      .eq("provider", "reawap").eq("provider_channel_id", m.numberId).maybeSingle();
    if (!channel) return "unknown_number";
    const phone = normalizePhone(m.from);
    if (!phone) return "bad_phone";
    const now = new Date().toISOString();

    const { data: contact, error: ce } = await sb.from("contacts").upsert(
      { tenant_id: channel.tenant_id, phone_e164: phone, last_seen_at: now, ...(m.name ? { name: m.name } : {}) },
      { onConflict: "tenant_id,phone_e164" },
    ).select("id").single();
    if (ce) throw new Error(ce.message);

    const { data: conv, error: ve } = await sb.from("conversations").upsert(
      { tenant_id: channel.tenant_id, channel_id: channel.id, contact_id: contact.id, last_inbound_at: now },
      { onConflict: "channel_id,contact_id" },
    ).select("id").single();
    if (ve) throw new Error(ve.message);

    const { data: inserted, error: me } = await sb.from("messages").upsert({
      tenant_id: channel.tenant_id, channel_id: channel.id, conversation_id: conv.id,
      direction: "in", sender: "contact", body: m.text, media_url: m.mediaUrl, msg_type: m.type,
      provider_message_id: m.providerMessageId, status: "received",
    }, { onConflict: "channel_id,provider_message_id", ignoreDuplicates: true }).select("id");
    if (me) throw new Error(me.message);
    if (!inserted || inserted.length === 0) return "duplicate_message";

    await sb.rpc("queue_send", { q: "inbound", msg: { message_id: inserted[0].id } });
    await sb.rpc("bump_usage", { t: channel.tenant_id, field: "messages_in", n: 1 });
    await sb.from("channels").update({ last_seen_at: now }).eq("id", channel.id);
    return "queued";
  }

  if (STATUS_MAP[evt.type]) {
    const d = (evt.data ?? {}) as Record<string, any>;
    if (!d.id) return "no_id";
    const patch: Record<string, unknown> = { status: STATUS_MAP[evt.type] };
    if (evt.type === "message.failed") patch.error = String(d.error?.message ?? d.error ?? "failed");
    await sb.from("messages").update(patch).eq("provider_message_id", String(d.id)).eq("direction", "out");
    return "status";
  }

  if (evt.type === "instance.connected" || evt.type === "instance.disconnected") {
    const connected = evt.type === "instance.connected";
    const now = new Date().toISOString();
    await sb.from("channels").update(
      connected ? { state: "connected", connected_at: now, last_seen_at: now } : { state: "disconnected" },
    ).eq("provider", "reawap").eq("provider_channel_id", String(evt.numberId ?? ""));
    return connected ? "connected" : "disconnected";
  }

  return "unhandled";
}

/** Work the inbound queue: up to 3 batches of 10. Failed jobs reappear after 60 s; dropped after 5 tries. */
export async function drain(sb: SupabaseClient, apiKey: string): Promise<void> {
  for (let batch = 0; batch < 3; batch++) {
    const { data: jobs, error } = await sb.rpc("queue_read", { q: "inbound", vt: 60, qty: 10 });
    if (error) { console.error("queue_read", error.message); return; }
    if (!jobs || jobs.length === 0) return;
    for (const job of jobs as { msg_id: number; read_ct: number; message: { message_id: string } }[]) {
      try {
        const reason = await processMessage(sb, apiKey, job.message.message_id);
        console.log("processed", job.message.message_id, reason);
        await sb.rpc("queue_delete", { q: "inbound", id: job.msg_id });
      } catch (e) {
        if (e instanceof RateLimited) { console.warn("rate limited", job.message.message_id); continue; }
        console.error("process failed", job.message.message_id, (e as Error).message);
        if (job.read_ct >= 5) await sb.rpc("queue_delete", { q: "inbound", id: job.msg_id });
      }
    }
  }
}

/** Every minute (pg_cron): retry queued messages and run due jobs. */
async function scheduler(req: Request): Promise<Response> {
  const sb = db();
  const { data: okSecret } = await sb.rpc("check_scheduler_secret", { s: req.headers.get("X-Scheduler-Secret") ?? "" });
  if (okSecret !== true) return json({ error: "unauthorized" }, 401);

  const apiKey = (Deno.env.get("REAWAP_API_KEY") ?? "").trim();
  await drain(sb, apiKey);

  const { data: jobs } = await sb.rpc("claim_jobs", { max_jobs: 25 });
  let done = 0;
  for (const job of (jobs ?? []) as Record<string, any>[]) {
    const handler = JOBS[job.kind as string];
    try {
      if (!handler) throw new Error(`no handler for ${job.kind}`);
      await handler(sb, apiKey, job);
      await sb.from("scheduled_jobs").update({ state: "done", last_error: null }).eq("id", job.id);
      done++;
    } catch (e) {
      const retry = (job.attempts ?? 1) < 3 && handler;
      await sb.from("scheduled_jobs").update({
        state: retry ? "pending" : "failed",
        run_at: new Date(Date.now() + 5 * 60_000).toISOString(),
        last_error: (e as Error).message,
      }).eq("id", job.id);
    }
  }
  return json({ ok: true, jobs: done });
}

type JobHandler = (sb: SupabaseClient, apiKey: string, job: Record<string, any>) => Promise<void>;
/** Job handlers are added per phase (billing, follow-ups, reminders, escalation). */
const JOBS: Record<string, JobHandler> = {
  handover_timeout: handoverTimeout,
  follow_up: followUp,
  booking_reminder: bookingReminder,
  weekly_report: weeklyReport,
};

Deno.serve(async (req) => {
  const path = new URL(req.url).pathname;
  if (path.endsWith("/scheduler")) return req.method === "POST" ? scheduler(req) : json({ error: "method not allowed" }, 405);
  const link = path.match(/\/connect\/(start|status|unlink)$/);
  if (link) {
    if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
    return handleConnect(db(), req, (Deno.env.get("REAWAP_API_KEY") ?? "").trim(), link[1] as "start" | "status" | "unlink");
  }
  if (req.method === "GET") return json({ ok: true, service: "wa-inbound" });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const raw = await req.text();
  const secret = (Deno.env.get("REAWAP_WEBHOOK_SECRET") ?? "").trim();
  const sigHeader = req.headers.get("Reawap-Signature");
  if (!(await verifySignature(secret, sigHeader, raw))) {
    // Diagnostics without exposing secrets: lengths, prefixes and clock skew only
    const t = Number(/t=(\d+)/.exec(sigHeader ?? "")?.[1]);
    console.warn("signature check failed", JSON.stringify({
      hasHeader: !!sigHeader,
      secretSet: secret.length > 0,
      secretLength: secret.length,
      secretLooksRight: secret.startsWith("whsec_"),
      apiKeySet: (Deno.env.get("REAWAP_API_KEY") ?? "").trim().startsWith("rw_"),
      clockSkewSeconds: Number.isFinite(t) ? Math.round(Date.now() / 1000 - t) : null,
      event: req.headers.get("Reawap-Event"),
    }));
    return json({ error: "bad signature" }, 401);
  }
  let evt: ReawapEvent;
  try { evt = JSON.parse(raw); } catch { return json({ error: "bad json" }, 400); }

  const sb = db();
  const ref = String(evt.id ?? req.headers.get("Reawap-Delivery") ?? crypto.randomUUID());
  const { data: stored, error } = await sb.from("webhook_events").upsert(
    { source: "reawap", event_ref: ref, payload: evt },
    { onConflict: "source,event_ref", ignoreDuplicates: true },
  ).select("id");
  if (error) return json({ error: "store failed" }, 500); // Reawap retries
  if (!stored || stored.length === 0) return json({ ok: true, duplicate: true });

  let result = "error";
  try {
    result = await handleEvent(sb, evt);
    await sb.from("webhook_events").update({ processed: true, error: result.startsWith("unknown") ? result : null })
      .eq("id", stored[0].id);
  } catch (e) {
    // Remove the stored event so Reawap's retry is processed instead of skipped as a duplicate
    console.error("event failed", ref, (e as Error).message);
    await sb.from("webhook_events").delete().eq("id", stored[0].id);
    return json({ error: "processing failed" }, 500);
  }

  const apiKey = (Deno.env.get("REAWAP_API_KEY") ?? "").trim();
  const work = drain(sb, apiKey).catch((e) => console.error("drain", e));
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work); else await work;
  return json({ ok: true, result });
});
