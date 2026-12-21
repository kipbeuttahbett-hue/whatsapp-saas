// Runs one queued inbound message: loads context, decides, applies actions, sends replies.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { type Context, decide, type MenuEntry } from "./decide.ts";
import { sendText } from "./reawap.ts";
import type { Faq } from "./text.ts";

export class RateLimited extends Error {}

type Row = Record<string, any>;

async function one(q: PromiseLike<{ data: any; error: any }>): Promise<Row | null> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data;
}

export async function processMessage(db: SupabaseClient, apiKey: string, messageId: string): Promise<string> {
  const msg = await one(db.from("messages").select("*").eq("id", messageId).maybeSingle());
  if (!msg || msg.direction !== "in") return "missing";

  const conv = await one(db.from("conversations").select("*").eq("id", msg.conversation_id).single());
  const [contact, channel, tenant, settings, sub] = await Promise.all([
    one(db.from("contacts").select("*").eq("id", conv!.contact_id).single()),
    one(db.from("channels").select("*").eq("id", msg.channel_id).single()),
    one(db.from("tenants").select("*").eq("id", msg.tenant_id).single()),
    one(db.from("bot_settings").select("*").eq("tenant_id", msg.tenant_id).single()),
    one(db.from("subscriptions").select("state").eq("tenant_id", msg.tenant_id).maybeSingle()),
  ]);
  const [{ data: menuRows }, { data: faqRows }, { data: staffRows }, { count: inboundCount }] = await Promise.all([
    db.from("menu_items").select("*").eq("tenant_id", msg.tenant_id),
    db.from("faqs").select("id, question, keywords, answer_en, answer_sw").eq("tenant_id", msg.tenant_id).eq("is_active", true),
    db.from("staff").select("phone_e164").eq("tenant_id", msg.tenant_id).eq("is_active", true),
    db.from("messages").select("id", { count: "exact", head: true })
      .eq("conversation_id", conv!.id).eq("direction", "in"),
  ]);

  const faqs = (faqRows ?? []) as Faq[];
  const menu: MenuEntry[] = (menuRows ?? []).map((m: Row) => {
    const linked = m.faq_id ? faqs.find((f) => f.id === m.faq_id) : undefined;
    return {
      position: m.position, label_en: m.label_en, label_sw: m.label_sw, action: m.action,
      answer_en: m.action === "faq" ? linked?.answer_en ?? null : m.answer_en,
      answer_sw: m.action === "faq" ? linked?.answer_sw ?? null : m.answer_sw,
    };
  });

  const ctx: Context = {
    now: new Date(),
    text: msg.body ?? "",
    subscriptionState: sub?.state ?? "pending_payment",
    isLive: !!tenant!.is_live,
    testNumbers: tenant!.test_numbers ?? [],
    contactPhone: contact!.phone_e164,
    contactLang: contact!.language === "sw" ? "sw" : "en",
    optedOut: !!contact!.opted_out_at,
    consentGiven: !!contact!.consent_at,
    isStaff: (staffRows ?? []).some((s: Row) => s.phone_e164 === contact!.phone_e164),
    pausedUntil: conv!.paused_until ? new Date(conv!.paused_until) : null,
    isFirstMessage: (inboundCount ?? 0) <= 1,
    settings: {
      welcome_en: settings!.welcome_en, welcome_sw: settings!.welcome_sw,
      consent_en: settings!.consent_en, consent_sw: settings!.consent_sw,
      fallback_en: settings!.fallback_en, fallback_sw: settings!.fallback_sw,
      match_threshold: Number(settings!.match_threshold ?? 0.35),
    },
    menu,
    faqs,
  };

  const decision = decide(ctx);
  const replies = decision.actions.filter((a) => a.kind === "reply");

  // Per-number send limit (ban protection). Leave the job in the queue if we are over it.
  if (replies.length > 0) {
    const since = new Date(Date.now() - 60_000).toISOString();
    const { count } = await db.from("messages").select("id", { count: "exact", head: true })
      .eq("channel_id", channel!.id).eq("direction", "out").gte("created_at", since);
    if ((count ?? 0) + replies.length > (channel!.sends_per_minute ?? 20)) throw new RateLimited("send limit");
  }

  for (const a of decision.actions) {
    switch (a.kind) {
      case "set_language":
        await db.from("contacts").update({ language: a.lang }).eq("id", contact!.id);
        break;
      case "opt_out":
        await db.from("contacts").update({ opted_out_at: new Date().toISOString() }).eq("id", contact!.id);
        break;
      case "opt_in":
        await db.from("contacts").update({ opted_out_at: null }).eq("id", contact!.id);
        break;
      case "consent_given":
        await db.from("contacts").update({ consent_at: new Date().toISOString() }).eq("id", contact!.id);
        break;
      case "reply":
        await sendReply(db, apiKey, { tenantId: msg.tenant_id, channel: channel!, conversationId: conv!.id, to: contact!.phone_e164, text: a.text });
        break;
    }
  }
  return decision.reason;
}

async function sendReply(
  db: SupabaseClient, apiKey: string,
  p: { tenantId: string; channel: Row; conversationId: string; to: string; text: string },
): Promise<void> {
  const out = await one(db.from("messages").insert({
    tenant_id: p.tenantId, channel_id: p.channel.id, conversation_id: p.conversationId,
    direction: "out", sender: "bot", body: p.text, status: "queued",
  }).select("id").single());
  const res = await sendText(apiKey, p.channel.provider_channel_id, p.to, p.text, out!.id);
  await db.from("messages").update(
    res.ok
      ? { status: "sent", provider_message_id: res.providerMessageId ?? null }
      : { status: "failed", error: `${res.status} ${res.error ?? ""}`.trim() },
  ).eq("id", out!.id);
  if (res.ok) await db.rpc("bump_usage", { t: p.tenantId, field: "messages_out", n: 1 });
  else console.error("send failed", res.status, res.error);
}
