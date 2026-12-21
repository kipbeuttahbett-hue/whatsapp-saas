// Scheduled jobs for Phase 2: follow-ups for customers who stopped answering, booking reminders, weekly report.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { loadLeadFlow, scheduleFollowUp, sendReply } from "./engine.ts";
import { dayLabel, type FlowState, localDay, numbered, questionText } from "./flows.ts";
import { isOpen } from "./text.ts";
import { tellOwner } from "./owner.ts";

type Row = Record<string, any>;

/** What to do with a follow-up job. Pure, for tests. */
export function followUpAction(i: {
  inFlow: boolean; askedAtMatches: boolean; repliedSince: boolean; optedOut: boolean; handedOver: boolean;
  active: boolean; n: number; limit: number; openNow: boolean;
}): "stop" | "later" | "send" {
  if (!i.active || !i.inFlow || !i.askedAtMatches || i.repliedSince || i.optedOut || i.handedOver) return "stop";
  if (i.n > i.limit) return "stop";
  return i.openNow ? "send" : "later";
}

export async function followUp(db: SupabaseClient, apiKey: string, job: Row): Promise<void> {
  const { conversation_id: convId, asked_at: askedAt, n } = job.payload ?? {};
  const { data: conv } = await db.from("conversations").select("*, contacts(phone_e164, language, opted_out_at)").eq("id", convId).maybeSingle();
  if (!conv) return;
  const [{ data: tenant }, { data: sub }, { data: settings }] = await Promise.all([
    db.from("tenants").select("business_hours, timezone, suspended_at, is_live, test_numbers").eq("id", conv.tenant_id).single(),
    db.from("subscriptions").select("state, plans!subscriptions_plan_code_fkey(limits)").eq("tenant_id", conv.tenant_id).single(),
    db.from("bot_settings").select("followup_en, followup_sw").eq("tenant_id", conv.tenant_id).single(),
  ]);
  const contact = conv.contacts as { phone_e164: string; language: string; opted_out_at: string | null };
  const fs = (conv.flow_state ?? {}) as FlowState;
  const testing = (tenant?.test_numbers ?? []).length > 0;
  const action = followUpAction({
    inFlow: conv.state === "in_flow" && !!fs.kind,
    askedAtMatches: fs.askedAt === askedAt,
    repliedSince: !!conv.last_inbound_at && new Date(conv.last_inbound_at) > new Date(askedAt),
    optedOut: !!contact.opted_out_at,
    handedOver: !!conv.paused_until && new Date(conv.paused_until) > new Date(),
    active: !!tenant && !tenant.suspended_at && ["active", "grace"].includes(sub?.state ?? "") &&
      (tenant.is_live || (testing && tenant.test_numbers.includes(contact.phone_e164))),
    n: Number(n ?? 1), limit: Number((sub as Row)?.plans?.limits?.follow_ups ?? 0),
    openNow: isOpen(new Date(), tenant?.business_hours, tenant?.timezone ?? "Africa/Nairobi"),
  });
  if (action === "stop") return;
  if (action === "later") {
    await db.from("scheduled_jobs").insert({
      tenant_id: conv.tenant_id, kind: "follow_up", run_at: new Date(Date.now() + 60 * 60_000).toISOString(),
      payload: job.payload, dedupe_key: `fu:${convId}:${askedAt}:${n}:${Math.floor(Date.now() / 3_600_000)}`,
    });
    return;
  }

  const lang = contact.language === "sw" ? "sw" : "en";
  let question = "";
  if (fs.kind === "lead") {
    const flow = await loadLeadFlow(db, conv.tenant_id);
    const q = flow?.id === fs.flowId ? flow.questions[fs.step] : undefined;
    question = q ? questionText(q, lang) : "";
  } else if (fs.kind === "booking") {
    question = fs.step === "day" ? numbered((fs.days ?? []).map((d) => dayLabel(d, lang)))
      : fs.step === "time" ? numbered(fs.times ?? []) : "";
  }
  const nudge = (lang === "sw" ? settings?.followup_sw : settings?.followup_en) || settings?.followup_en || "";
  const { data: channel } = await db.from("channels").select("*").eq("id", conv.channel_id).single();
  if (!channel || channel.state !== "connected") return;
  await sendReply(db, apiKey, {
    tenantId: conv.tenant_id, channel, conversationId: conv.id, to: contact.phone_e164,
    text: question ? `${nudge}\n\n${question}` : nudge, sender: "bot",
  });
  const limit = Number((sub as Row)?.plans?.limits?.follow_ups ?? 0);
  if (Number(n) < limit) await scheduleFollowUp(db, conv.tenant_id, conv.id, askedAt, Number(n) + 1);
}

export async function bookingReminder(db: SupabaseClient, apiKey: string, job: Row): Promise<void> {
  const { booking_id: id, which } = job.payload ?? {};
  const { data: b } = await db.from("bookings").select("*, contacts(phone_e164, language, opted_out_at)").eq("id", id).maybeSingle();
  if (!b || b.state !== "confirmed" || new Date(b.starts_at) <= new Date()) return;
  const contact = b.contacts as { phone_e164: string; language: string; opted_out_at: string | null };
  if (contact.opted_out_at) return;
  const [{ data: tenant }, { data: sub }, { data: conv }] = await Promise.all([
    db.from("tenants").select("name, suspended_at").eq("id", b.tenant_id).single(),
    db.from("subscriptions").select("state").eq("tenant_id", b.tenant_id).single(),
    db.from("conversations").select("id, channel_id").eq("tenant_id", b.tenant_id).eq("contact_id", b.contact_id)
      .order("last_inbound_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (!tenant || tenant.suspended_at || !["active", "grace"].includes(sub?.state ?? "") || !conv) return;
  const { data: channel } = await db.from("channels").select("*").eq("id", conv.channel_id).single();
  if (!channel || channel.state !== "connected") return;

  const lang = contact.language === "sw" ? "sw" : "en";
  const start = new Date(b.starts_at);
  const day = localDay(start);
  const time = start.toLocaleTimeString("en-GB", { timeZone: "Africa/Nairobi", hour: "2-digit", minute: "2-digit" });
  const isToday = day === localDay(new Date());
  const when = lang === "sw" ? `${isToday ? "leo" : dayLabel(day, "sw")} saa ${time}` : `${isToday ? "today" : dayLabel(day, "en")} at ${time}`;
  const what = b.note ? (lang === "sw" ? ` (${b.note})` : ` for ${b.note}`) : "";
  const text = lang === "sw"
    ? `Kikumbusho: una miadi na ${tenant.name} ${when}${what}. Ukitaka kubadilisha, andika 'mtu'.`
    : `Reminder: your booking with ${tenant.name} is ${when}${what}. To change it, type 'agent'.`;
  await sendReply(db, apiKey, { tenantId: b.tenant_id, channel, conversationId: conv.id, to: contact.phone_e164, text, sender: "bot" });
  void which;
}

export async function weeklyReport(db: SupabaseClient, apiKey: string, job: Row): Promise<void> {
  const t = job.tenant_id as string;
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const count = async (q: any) => (await q).count ?? 0;
  const [chats, newContacts, inbound, handovers, leads, hot, bookings, ai, { data: tenant }] = await Promise.all([
    count(db.from("conversations").select("id", { count: "exact", head: true }).eq("tenant_id", t).gte("last_inbound_at", since)),
    count(db.from("contacts").select("id", { count: "exact", head: true }).eq("tenant_id", t).gte("first_seen_at", since)),
    count(db.from("messages").select("id", { count: "exact", head: true }).eq("tenant_id", t).eq("direction", "in").gte("created_at", since)),
    count(db.from("handovers").select("id", { count: "exact", head: true }).eq("tenant_id", t).gte("assigned_at", since)),
    count(db.from("leads").select("id", { count: "exact", head: true }).eq("tenant_id", t).gte("created_at", since)),
    count(db.from("leads").select("id", { count: "exact", head: true }).eq("tenant_id", t).eq("temperature", "hot").gte("created_at", since)),
    count(db.from("bookings").select("id", { count: "exact", head: true }).eq("tenant_id", t).gte("created_at", since)),
    count(db.from("messages").select("id", { count: "exact", head: true }).eq("tenant_id", t).eq("sender", "ai").gte("created_at", since)),
    db.from("tenants").select("name").eq("id", t).single(),
  ]);
  const lines = [
    `JUZA weekly report for ${tenant?.name ?? "your business"} (last 7 days)`,
    "",
    `Customers who messaged: ${chats} (${newContacts} new)`,
    `Messages from customers: ${inbound}`,
    `Chats passed to your team: ${handovers}`,
    leads ? `Leads collected: ${leads}${hot ? ` (${hot} hot)` : ""}` : "",
    bookings ? `Bookings made: ${bookings}` : "",
    ai ? `AI replies: ${ai}` : "",
    "",
    `See the details: ${(Deno.env.get("APP_URL") ?? "https://juza-seven.vercel.app").trim()}/dashboard`,
  ].filter((l, i, a) => l !== "" || (a[i - 1] !== "" && i > 0));
  await tellOwner(db, apiKey, t, lines.join("\n"), `weekly:${t}:${job.id}`);
}
