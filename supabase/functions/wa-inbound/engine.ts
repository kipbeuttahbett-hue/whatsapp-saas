// Runs one queued inbound message: loads context, decides, applies actions, sends replies.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { type Context, decide, type MenuEntry } from "./decide.ts";
import { sendText } from "./reawap.ts";
import { type Faq, isOpen, MORE_DEFAULTS, refCode } from "./text.ts";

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
    db.from("staff").select("id, name, phone_e164").eq("tenant_id", msg.tenant_id).eq("is_active", true),
    db.from("messages").select("id", { count: "exact", head: true })
      .eq("conversation_id", conv!.id).eq("direction", "in"),
  ]);

  const faqs = (faqRows ?? []) as Faq[];
  const staff = (staffRows ?? []) as Row[];
  const menu: MenuEntry[] = (menuRows ?? []).map((m: Row) => {
    const linked = m.faq_id ? faqs.find((f) => f.id === m.faq_id) : undefined;
    return {
      position: m.position, label_en: m.label_en, label_sw: m.label_sw, action: m.action,
      answer_en: m.action === "faq" ? linked?.answer_en ?? null : m.answer_en,
      answer_sw: m.action === "faq" ? linked?.answer_sw ?? null : m.answer_sw,
    };
  });
  const now = new Date();
  const openNow = isOpen(now, tenant!.business_hours, tenant!.timezone ?? "Africa/Nairobi");

  const ctx: Context = {
    now,
    text: msg.body ?? "",
    messageType: msg.msg_type ?? "text",
    subscriptionState: sub?.state ?? "pending_payment",
    suspended: !!tenant!.suspended_at,
    isLive: !!tenant!.is_live,
    testNumbers: tenant!.test_numbers ?? [],
    contactPhone: contact!.phone_e164,
    contactLang: contact!.language === "sw" ? "sw" : "en",
    optedOut: !!contact!.opted_out_at,
    consentGiven: !!contact!.consent_at,
    isStaff: staff.some((s) => s.phone_e164 === contact!.phone_e164),
    hasStaff: staff.length > 0,
    isOpenNow: openNow,
    pausedUntil: conv!.paused_until ? new Date(conv!.paused_until) : null,
    isFirstMessage: (inboundCount ?? 0) <= 1,
    settings: {
      welcome_en: settings!.welcome_en, welcome_sw: settings!.welcome_sw,
      consent_en: settings!.consent_en, consent_sw: settings!.consent_sw,
      fallback_en: settings!.fallback_en, fallback_sw: settings!.fallback_sw,
      away_en: settings!.away_en, away_sw: settings!.away_sw,
      handover_keywords: settings!.handover_keywords ?? [],
      match_threshold: Number(settings!.match_threshold ?? 0.35),
    },
    menu,
    faqs,
  };

  const decision = decide(ctx);
  const sends = decision.actions.filter((a) => a.kind === "reply" || a.kind === "handover" || a.kind === "staff_command").length;

  // Per-number send limit (ban protection). Leave the job in the queue if we are over it.
  if (sends > 0) {
    const since = new Date(Date.now() - 60_000).toISOString();
    const { count } = await db.from("messages").select("id", { count: "exact", head: true })
      .eq("channel_id", channel!.id).eq("direction", "out").gte("created_at", since);
    if ((count ?? 0) + sends * 2 > (channel!.sends_per_minute ?? 20)) throw new RateLimited("send limit");
  }

  const send = (to: string, text: string, sender: "bot" | "system" = "bot", conversationId = conv!.id) =>
    sendReply(db, apiKey, { tenantId: msg.tenant_id, channel: channel!, conversationId, to, text, sender });

  for (const a of decision.actions) {
    switch (a.kind) {
      case "set_language":
        await db.from("contacts").update({ language: a.lang }).eq("id", contact!.id);
        break;
      case "opt_out":
        await db.from("contacts").update({ opted_out_at: now.toISOString() }).eq("id", contact!.id);
        break;
      case "opt_in":
        await db.from("contacts").update({ opted_out_at: null }).eq("id", contact!.id);
        break;
      case "consent_given":
        await db.from("contacts").update({ consent_at: now.toISOString() }).eq("id", contact!.id);
        break;
      case "reply":
        await send(contact!.phone_e164, a.text);
        break;
      case "handover":
        await startHandover(db, {
          tenantId: msg.tenant_id, conv: conv!, contact: contact!, reason: a.reason, lang: a.lang, openNow,
          pauseHours: Number(settings!.handover_pause_hrs ?? 48), timeoutMin: Number(settings!.handover_timeout_min ?? 30), send,
        });
        break;
      case "staff_command":
        await staffCommand(db, { tenantId: msg.tenant_id, staffPhone: contact!.phone_e164, staff, cmd: a.cmd, code: a.code, send });
        break;
    }
  }
  return decision.reason;
}

type Send = (to: string, text: string, sender?: "bot" | "system", conversationId?: string) => Promise<boolean>;

async function startHandover(db: SupabaseClient, p: {
  tenantId: string; conv: Row; contact: Row; reason: string; lang: "en" | "sw"; openNow: boolean; pauseHours: number; timeoutMin: number; send: Send;
}): Promise<void> {
  const { data: picked } = await db.rpc("next_staff", { t: p.tenantId });
  const staff = picked && (picked as Row).id ? (picked as Row) : null;
  if (!staff) {
    await p.send(p.contact.phone_e164, p.lang === "sw" ? MORE_DEFAULTS.no_staff_sw : MORE_DEFAULTS.no_staff_en);
    return;
  }

  const { data: recent } = await db.from("messages").select("body, direction, msg_type")
    .eq("conversation_id", p.conv.id).order("created_at", { ascending: false }).limit(6);
  const lines = (recent ?? []).reverse()
    .filter((m: Row) => m.direction === "in")
    .map((m: Row) => `• ${m.body?.trim() ? m.body.trim().slice(0, 200) : `[${m.msg_type}]`}`);
  const code = refCode();
  const who = p.contact.name ? `${p.contact.name} (${p.contact.phone_e164})` : p.contact.phone_e164;
  const summary = lines.join("\n");

  const { data: ho } = await db.from("handovers").insert({
    tenant_id: p.tenantId, conversation_id: p.conv.id, staff_id: staff.id, ref_code: code,
    reason: p.reason, summary, state: "assigned",
  }).select("id").single();
  // Follow-up if the staff member doesn't reply ACCEPT in time
  if (ho) {
    await db.from("scheduled_jobs").insert({
      tenant_id: p.tenantId, kind: "handover_timeout", run_at: new Date(Date.now() + p.timeoutMin * 60_000).toISOString(),
      payload: { handover_id: ho.id, step: 1 }, dedupe_key: `handover:${ho.id}:1`,
    });
  }
  await db.from("conversations").update({
    state: "handed_over",
    paused_until: new Date(Date.now() + p.pauseHours * 3600_000).toISOString(),
  }).eq("id", p.conv.id);
  await db.rpc("bump_usage", { t: p.tenantId, field: "handovers", n: 1 });

  const waLink = `https://wa.me/${p.contact.phone_e164.replace(/^\+/, "")}`;
  await p.send(staff.phone_e164,
    `New customer for you: ${who}\n\nThey wrote:\n${summary || "• (no text)"}\n\nChat with them: ${waLink}\n\n` +
    `Reply ACCEPT ${code} to take it, and DONE ${code} when finished (the bot then answers them again).`,
    "system");

  const first = String(staff.name ?? "our team").split(" ")[0];
  const msg = p.openNow
    ? (p.lang === "sw" ? MORE_DEFAULTS.handover_sw(first) : MORE_DEFAULTS.handover_en(first))
    : (p.lang === "sw" ? MORE_DEFAULTS.handover_closed_sw(first) : MORE_DEFAULTS.handover_closed_en(first));
  await p.send(p.contact.phone_e164, msg);
}

async function staffCommand(db: SupabaseClient, p: {
  tenantId: string; staffPhone: string; staff: Row[]; cmd: "accept" | "done"; code: string; send: Send;
}): Promise<void> {
  const me = p.staff.find((s) => s.phone_e164 === p.staffPhone);
  const { data: h } = await db.from("handovers").select("*")
    .eq("tenant_id", p.tenantId).eq("staff_id", me?.id ?? "").eq("ref_code", p.code)
    .in("state", ["assigned", "accepted"]).order("assigned_at", { ascending: false }).limit(1).maybeSingle();
  if (!h) {
    await p.send(p.staffPhone, `No open chat with code ${p.code} is assigned to you.`, "system");
    return;
  }
  const now = new Date().toISOString();
  if (p.cmd === "accept") {
    await db.from("handovers").update({ state: "accepted", accepted_at: now }).eq("id", h.id);
    await p.send(p.staffPhone, `Got it. Chat ${p.code} is yours. Reply DONE ${p.code} when you finish.`, "system");
  } else {
    await db.from("handovers").update({ state: "done", done_at: now, accepted_at: h.accepted_at ?? now }).eq("id", h.id);
    await db.from("conversations").update({ state: "bot", paused_until: null }).eq("id", h.conversation_id);
    await p.send(p.staffPhone, `Thanks. Chat ${p.code} is closed and the bot is answering that customer again.`, "system");
  }
}

export async function sendReply(
  db: SupabaseClient, apiKey: string,
  p: { tenantId: string; channel: Row; conversationId: string; to: string; text: string; sender: "bot" | "system" },
): Promise<boolean> {
  // Messages to staff are stored in the customer's conversation as "system" so the history shows the handover
  const out = await one(db.from("messages").insert({
    tenant_id: p.tenantId, channel_id: p.channel.id, conversation_id: p.conversationId,
    direction: "out", sender: p.sender, body: p.text, status: "queued",
  }).select("id").single());
  const res = await sendText(apiKey, p.channel.provider_channel_id, p.to, p.text, out!.id);
  await db.from("messages").update(
    res.ok
      ? { status: "sent", provider_message_id: res.providerMessageId ?? null }
      : { status: "failed", error: `${res.status} ${res.error ?? ""}`.trim() },
  ).eq("id", out!.id);
  if (res.ok) await db.rpc("bump_usage", { t: p.tenantId, field: "messages_out", n: 1 });
  else console.error("send failed", res.status, res.error);
  return res.ok;
}
