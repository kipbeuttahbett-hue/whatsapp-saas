// Runs one queued inbound message: loads context, decides, applies actions, sends replies.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { type Action, type Context, decide, type MenuEntry } from "./decide.ts";
import { sendText } from "./reawap.ts";
import { type Faq, isOpen, MORE_DEFAULTS, refCode } from "./text.ts";
import { dayLabel, type FlowState, freeSlots, type LeadFlow, type Question, slotInstant } from "./flows.ts";
import { askGroq, hoursText } from "./ai.ts";
import { tellOwner } from "./owner.ts";

export class RateLimited extends Error {}

type Row = Record<string, any>;
export const FOLLOW_UP_HOURS = [24, 72, 168]; // day 1, 3 and 7 after the unanswered question

async function one(q: PromiseLike<{ data: any; error: any }>): Promise<Row | null> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data;
}

export async function loadLeadFlow(db: SupabaseClient, tenantId: string): Promise<LeadFlow | null> {
  const { data: f } = await db.from("flows").select("id").eq("tenant_id", tenantId).eq("kind", "lead_capture")
    .eq("is_active", true).order("created_at").limit(1).maybeSingle();
  if (!f) return null;
  const { data: qs } = await db.from("flow_questions").select("*").eq("flow_id", f.id).order("position");
  const questions: Question[] = (qs ?? []).map((q: Row) => ({
    key: q.field_key, prompt_en: q.prompt_en, prompt_sw: q.prompt_sw, type: q.answer_type,
    options: Array.isArray(q.options) ? q.options : [], required: q.is_required,
  }));
  return { id: f.id, questions };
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
    one(db.from("subscriptions").select("state, plans!subscriptions_plan_code_fkey(limits)").eq("tenant_id", msg.tenant_id).maybeSingle()),
  ]);
  const limits: Row = (sub as Row)?.plans?.limits ?? {};
  const month = new Date().toISOString().slice(0, 8) + "01";
  const since30 = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [{ data: menuRows }, { data: faqRows }, { data: staffRows }, { count: inboundCount }, { data: flowRows }, { data: usage }, { count: recentLeads }] =
    await Promise.all([
      db.from("menu_items").select("*").eq("tenant_id", msg.tenant_id),
      db.from("faqs").select("id, question, keywords, answer_en, answer_sw").eq("tenant_id", msg.tenant_id).eq("is_active", true),
      db.from("staff").select("id, name, phone_e164").eq("tenant_id", msg.tenant_id).eq("is_active", true),
      db.from("messages").select("id", { count: "exact", head: true }).eq("conversation_id", conv!.id).eq("direction", "in"),
      db.from("flows").select("id, kind").eq("tenant_id", msg.tenant_id).eq("is_active", true),
      db.from("usage_counters").select("ai_replies").eq("tenant_id", msg.tenant_id).eq("month", month).maybeSingle(),
      db.from("leads").select("id", { count: "exact", head: true }).eq("contact_id", contact!.id).gte("created_at", since30),
    ]);

  const faqs = (faqRows ?? []) as Faq[];
  const staff = (staffRows ?? []) as Row[];
  const flowKind = new Map((flowRows ?? []).map((f: Row) => [f.id, f.kind === "booking" ? "booking" : "lead"]));
  const menu: MenuEntry[] = (menuRows ?? []).map((m: Row) => {
    const linked = m.faq_id ? faqs.find((f) => f.id === m.faq_id) : undefined;
    return {
      position: m.position, label_en: m.label_en, label_sw: m.label_sw, action: m.action,
      answer_en: m.action === "faq" ? linked?.answer_en ?? null : m.answer_en,
      answer_sw: m.action === "faq" ? linked?.answer_sw ?? null : m.answer_sw,
      flowId: m.flow_id, flowKind: m.flow_id ? (flowKind.get(m.flow_id) as "lead" | "booking" | undefined) ?? null : null,
    };
  });
  const leadCapture = limits.lead_capture === true;
  const leadFlow = leadCapture ? await loadLeadFlow(db, msg.tenant_id) : null;
  const flowState: FlowState | null = conv!.state === "in_flow" && conv!.flow_state?.kind ? conv!.flow_state as FlowState : null;

  // Booking availability (Wekeza): only worked out when this chat could be booking
  const slots = (settings!.booking_slots ?? {}) as Record<string, string[]>;
  const bookingOn = limits.bookings === true && Object.values(slots).some((v) => v?.length);
  const bookingInPlay = bookingOn && (flowState?.kind === "booking" || menu.some((m) => m.flowKind === "booking"));
  let free: Record<string, string[]> = {};
  if (bookingInPlay) {
    const { data: taken } = await db.from("bookings").select("starts_at").eq("tenant_id", msg.tenant_id)
      .in("state", ["requested", "confirmed"]).gte("starts_at", new Date().toISOString())
      .lte("starts_at", new Date(Date.now() + 15 * 86_400_000).toISOString());
    free = freeSlots(new Date(), slots, (taken ?? []).map((b: Row) => b.starts_at));
  }

  const aiCap = Number(limits.ai_replies_month ?? 0);
  const aiUsed = Number(usage?.ai_replies ?? 0);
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
    flowState,
    leadFlow,
    leadCapture,
    leadBeforeHandover: settings!.lead_before_handover !== false,
    recentLead: (recentLeads ?? 0) > 0,
    booking: { enabled: bookingOn, free },
    ai: { enabled: settings!.ai_enabled === true && aiCap !== 0, left: aiCap < 0 ? -1 : Math.max(0, aiCap - aiUsed) },
  };

  const decision = decide(ctx);
  const sends = decision.actions.filter((a) => ["reply", "handover", "staff_command", "create_booking", "ai_reply"].includes(a.kind)).length;

  // Per-number send limit (ban protection). Leave the job in the queue if we are over it.
  if (sends > 0) {
    const since = new Date(Date.now() - 60_000).toISOString();
    const { count } = await db.from("messages").select("id", { count: "exact", head: true })
      .eq("channel_id", channel!.id).eq("direction", "out").gte("created_at", since);
    if ((count ?? 0) + sends * 2 > (channel!.sends_per_minute ?? 20)) throw new RateLimited("send limit");
  }

  const send = (to: string, text: string, sender: "bot" | "system" | "ai" = "bot", conversationId = conv!.id) =>
    sendReply(db, apiKey, { tenantId: msg.tenant_id, channel: channel!, conversationId, to, text, sender });
  const handoverCtx = {
    tenantId: msg.tenant_id, conv: conv!, contact: contact!, openNow,
    pauseHours: Number(settings!.handover_pause_hrs ?? 48), timeoutMin: Number(settings!.handover_timeout_min ?? 30), send,
  };
  let leadId: string | null = null;

  for (const a of decision.actions as Action[]) {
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
      case "set_flow":
        await db.from("conversations").update({ flow_state: a.state ?? {}, state: a.state ? "in_flow" : "bot" }).eq("id", conv!.id);
        if (a.state && Number(limits.follow_ups ?? 0) > 0) {
          await scheduleFollowUp(db, msg.tenant_id, conv!.id, a.state.askedAt, 1);
        }
        break;
      case "save_lead": {
        const { data: lead } = await db.from("leads").insert({
          tenant_id: msg.tenant_id, contact_id: contact!.id, conversation_id: conv!.id, answers: a.answers,
          score: a.score, temperature: a.temperature, state: a.handedOver ? "handed_over" : "new",
        }).select("id").single();
        leadId = lead?.id ?? null;
        const name = typeof a.answers.name === "string" ? a.answers.name.trim() : "";
        if (name && !contact!.name) await db.from("contacts").update({ name: name.slice(0, 80) }).eq("id", contact!.id);
        break;
      }
      case "handover":
        await startHandover(db, { ...handoverCtx, reason: a.reason, lang: a.lang, summary: a.summary, leadId });
        break;
      case "staff_command":
        await staffCommand(db, { tenantId: msg.tenant_id, staffPhone: contact!.phone_e164, staff, cmd: a.cmd, code: a.code, send });
        break;
      case "create_booking":
        await createBooking(db, { ...a, tenantId: msg.tenant_id, contact: contact!, convId: conv!.id, limits,
          slotMinutes: Number(settings!.slot_minutes ?? 60), send });
        break;
      case "ai_reply": {
        const key = (Deno.env.get("GROQ_API_KEY") ?? "").trim();
        let ai = null;
        if (key) {
          const { data: hist } = await db.from("messages").select("direction, body, sender").eq("conversation_id", conv!.id)
            .neq("sender", "system").order("created_at", { ascending: false }).limit(7);
          try {
            ai = await askGroq(key, (Deno.env.get("GROQ_MODEL") ?? "").trim() || "openai/gpt-oss-120b", {
              businessName: tenant!.name, industry: tenant!.industry, location: tenant!.location,
              hoursText: hoursText(tenant!.business_hours), notes: settings!.ai_notes ?? "",
              faqs: faqs.map((f) => ({ question: f.question, answer_en: f.answer_en, answer_sw: f.answer_sw })),
              menu: menu.map((m) => `${m.position}. ${m.label_en}`),
              history: (hist ?? []).slice(1).reverse().filter((h: Row) => h.body)
                .map((h: Row) => ({ from: h.direction === "in" ? "customer" as const : "business" as const, text: h.body })),
              message: msg.body ?? "", lang: a.lang,
            });
          } catch (e) {
            console.warn("ai failed", (e as Error).message);
          }
        }
        if (!ai) { await send(contact!.phone_e164, a.fallback); break; }
        const used = await db.rpc("bump_usage", { t: msg.tenant_id, field: "ai_replies", n: 1 });
        if (ai.handover) {
          await startHandover(db, { ...handoverCtx, reason: "ai_handover", lang: a.lang, leadId });
        } else {
          await send(contact!.phone_e164, ai.reply, "ai");
        }
        if (aiCap > 0 && Number(used.data ?? 0) >= aiCap) await aiCapNotice(db, apiKey, msg.tenant_id, aiCap);
        break;
      }
    }
  }
  return decision.reason;
}

export async function scheduleFollowUp(db: SupabaseClient, tenantId: string, convId: string, askedAt: string, n: number) {
  const hours = FOLLOW_UP_HOURS[n - 1];
  if (!hours) return;
  await db.from("scheduled_jobs").insert({
    tenant_id: tenantId, kind: "follow_up", run_at: new Date(new Date(askedAt).getTime() + hours * 3_600_000).toISOString(),
    payload: { conversation_id: convId, asked_at: askedAt, n }, dedupe_key: `fu:${convId}:${askedAt}:${n}`,
  });
}

async function aiCapNotice(db: SupabaseClient, apiKey: string, tenantId: string, cap: number) {
  const month = new Date().toISOString().slice(0, 7);
  // The job row is only the "already told them this month" marker
  const { error } = await db.from("scheduled_jobs").insert({
    tenant_id: tenantId, kind: "ai_cap_notice", run_at: new Date().toISOString(), state: "done",
    dedupe_key: `aicap:${tenantId}:${month}`,
  });
  if (error) return; // already sent this month
  await tellOwner(db, apiKey, tenantId,
    `JUZA: your bot has used all ${cap.toLocaleString("en-KE")} AI replies for this month. It keeps answering from your menu and questions; ` +
    `AI replies start again on the 1st. To get more, upgrade your plan in Settings.`, `aicap:${tenantId}:${month}`);
}

type Send = (to: string, text: string, sender?: "bot" | "system" | "ai", conversationId?: string) => Promise<boolean>;

async function startHandover(db: SupabaseClient, p: {
  tenantId: string; conv: Row; contact: Row; reason: string; lang: "en" | "sw"; openNow: boolean; pauseHours: number;
  timeoutMin: number; send: Send; summary?: string; leadId?: string | null;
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
  const summary = p.summary ? `${p.summary}\n\nLast messages:\n${lines.slice(-3).join("\n")}` : lines.join("\n");

  const { data: ho } = await db.from("handovers").insert({
    tenant_id: p.tenantId, conversation_id: p.conv.id, staff_id: staff.id, ref_code: code, lead_id: p.leadId ?? null,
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
    state: "handed_over", flow_state: {},
    paused_until: new Date(Date.now() + p.pauseHours * 3600_000).toISOString(),
  }).eq("id", p.conv.id);
  await db.rpc("bump_usage", { t: p.tenantId, field: "handovers", n: 1 });

  const waLink = `https://wa.me/${p.contact.phone_e164.replace(/^\+/, "")}`;
  await p.send(staff.phone_e164,
    `New customer for you: ${who}\n\n${p.summary ? "Details:" : "They wrote:"}\n${summary || "• (no text)"}\n\nChat with them: ${waLink}\n\n` +
    `Reply ACCEPT ${code} to take it, and DONE ${code} when finished (the bot then answers them again).`,
    "system");

  const first = String(staff.name ?? "our team").split(" ")[0];
  const msg = p.openNow
    ? (p.lang === "sw" ? MORE_DEFAULTS.handover_sw(first) : MORE_DEFAULTS.handover_en(first))
    : (p.lang === "sw" ? MORE_DEFAULTS.handover_closed_sw(first) : MORE_DEFAULTS.handover_closed_en(first));
  await p.send(p.contact.phone_e164, msg);
}

async function createBooking(db: SupabaseClient, p: {
  day: string; time: string; service: string; lang: "en" | "sw"; tenantId: string; contact: Row; convId: string;
  limits: Row; slotMinutes: number; send: Send;
}): Promise<void> {
  const starts = slotInstant(p.day, p.time);
  const ends = new Date(starts.getTime() + p.slotMinutes * 60_000);
  const { data: booking, error } = await db.from("bookings").insert({
    tenant_id: p.tenantId, contact_id: p.contact.id, kind: "appointment", starts_at: starts.toISOString(),
    ends_at: ends.toISOString(), state: "confirmed", note: p.service || null,
  }).select("id").single();
  if (error || !booking) {
    await p.send(p.contact.phone_e164, p.lang === "sw"
      ? "Samahani, nafasi hiyo imechukuliwa sasa hivi. Chagua kupanga tena kwenye menyu, au andika 'mtu' kuongea na timu yetu."
      : "Sorry, that time was just taken. Pick the booking option from the menu to try again, or type 'agent' to talk to our team.");
    return;
  }
  const when = `${dayLabel(p.day, p.lang)}, ${p.time}`;
  const reminders = p.limits.booking_reminders === true;
  await p.send(p.contact.phone_e164, p.lang === "sw"
    ? `Umepanga: ${when}${p.service ? ` (${p.service})` : ""}.${reminders ? " Tutakukumbusha." : ""} Ukitaka kubadilisha, andika 'mtu'.`
    : `You're booked: ${when}${p.service ? ` for ${p.service}` : ""}.${reminders ? " We'll send you a reminder." : ""} To change it, type 'agent'.`);

  if (reminders) {
    for (const [label, hours] of [["24h", 24], ["2h", 2]] as const) {
      const at = starts.getTime() - hours * 3_600_000;
      if (at > Date.now() + 10 * 60_000) {
        await db.from("scheduled_jobs").insert({
          tenant_id: p.tenantId, kind: "booking_reminder", run_at: new Date(at).toISOString(),
          payload: { booking_id: booking.id, which: label }, dedupe_key: `bk:${booking.id}:${label}`,
        });
      }
    }
  }
  // Tell the next person on duty (no handover: the bot keeps answering this customer)
  const { data: picked } = await db.rpc("next_staff", { t: p.tenantId });
  if (picked && (picked as Row).id) {
    const who = p.contact.name ? `${p.contact.name} (${p.contact.phone_e164})` : p.contact.phone_e164;
    await p.send((picked as Row).phone_e164, `New booking: ${who}\n${dayLabel(p.day, "en")} at ${p.time}${p.service ? `\nFor: ${p.service}` : ""}`, "system", p.convId);
  }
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
    if (h.lead_id) await db.from("leads").update({ state: "accepted", updated_at: now }).eq("id", h.lead_id);
    await p.send(p.staffPhone, `Got it. Chat ${p.code} is yours. Reply DONE ${p.code} when you finish.`, "system");
  } else {
    await db.from("handovers").update({ state: "done", done_at: now, accepted_at: h.accepted_at ?? now }).eq("id", h.id);
    await db.from("conversations").update({ state: "bot", paused_until: null }).eq("id", h.conversation_id);
    await p.send(p.staffPhone, `Thanks. Chat ${p.code} is closed and the bot is answering that customer again.`, "system");
  }
}

export async function sendReply(
  db: SupabaseClient, apiKey: string,
  p: { tenantId: string; channel: Row; conversationId: string; to: string; text: string; sender: "bot" | "system" | "ai" },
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
