// Handover follow-up: when a staff member hasn't replied ACCEPT in time.
//   step 1: remind the same person
//   step 2 (plans with staff_escalation only): pass to the next person, or tell the owner if there's no one else
//   step 3 (same plans): tell the owner
// Outside opening hours the step waits an hour and tries again.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { sendReply } from "./engine.ts";
import { isOpen } from "./text.ts";

type Row = Record<string, any>;
export type FollowUp = "stop" | "later" | "remind" | "reassign" | "tell_owner";

export function nextFollowUp(i: { state: string; step: number; canEscalate: boolean; otherStaff: boolean; openNow: boolean }): FollowUp {
  if (i.state !== "assigned") return "stop"; // accepted or done: nothing to chase
  if (!i.openNow) return "later";
  if (i.step <= 1) return "remind";             // every plan: one reminder to the staff member
  if (!i.canEscalate) return "stop";            // owner alerts are an Accelerator Pro feature (product lock 5)
  if (i.step === 2 && i.otherStaff) return "reassign";
  return "tell_owner";
}

const wa = (e164: string) => `https://wa.me/${e164.replace(/^\+/, "")}`;

export async function handoverTimeout(db: SupabaseClient, apiKey: string, job: Row): Promise<void> {
  const step = Number(job.payload?.step ?? 1);
  const { data: h } = await db.from("handovers").select("*").eq("id", job.payload?.handover_id).maybeSingle();
  if (!h) return;
  const [{ data: conv }, { data: tenant }, { data: settings }, { data: sub }, { count: staffCount }] = await Promise.all([
    db.from("conversations").select("id, channel_id, contacts(name, phone_e164)").eq("id", h.conversation_id).single(),
    db.from("tenants").select("business_hours, timezone, suspended_at").eq("id", h.tenant_id).single(),
    db.from("bot_settings").select("handover_timeout_min").eq("tenant_id", h.tenant_id).single(),
    db.from("subscriptions").select("state, plans!subscriptions_plan_code_fkey(limits)").eq("tenant_id", h.tenant_id).single(),
    db.from("staff").select("id", { count: "exact", head: true }).eq("tenant_id", h.tenant_id).eq("is_active", true),
  ]);
  if (!conv || !tenant || tenant.suspended_at || !["active", "grace"].includes(sub?.state ?? "")) return;

  const action = nextFollowUp({
    state: h.state, step,
    canEscalate: (sub as Row)?.plans?.limits?.staff_escalation === true,
    otherStaff: (staffCount ?? 0) > 1,
    openNow: isOpen(new Date(), tenant.business_hours, tenant.timezone ?? "Africa/Nairobi"),
  });
  if (action === "stop") return;

  const timeout = Number(settings?.handover_timeout_min ?? 30);
  const schedule = (nextStep: number, minutes: number) => db.from("scheduled_jobs").insert({
    tenant_id: h.tenant_id, kind: "handover_timeout", run_at: new Date(Date.now() + minutes * 60_000).toISOString(),
    payload: { handover_id: h.id, step: nextStep },
    dedupe_key: `handover:${h.id}:${nextStep}:${Math.floor(Date.now() / 3_600_000)}`,
  });
  if (action === "later") { await schedule(step, 60); return; }

  const { data: channel } = await db.from("channels").select("*").eq("id", conv.channel_id).single();
  if (!channel || channel.state !== "connected") return;
  const contact = conv.contacts as unknown as { name: string | null; phone_e164: string };
  const who = contact.name ? `${contact.name} (${contact.phone_e164})` : contact.phone_e164;
  const waited = Math.round((Date.now() - new Date(h.assigned_at).getTime()) / 60_000);
  const send = (to: string, text: string) =>
    sendReply(db, apiKey, { tenantId: h.tenant_id, channel, conversationId: h.conversation_id, to, text, sender: "system" });
  const { data: current } = await db.from("staff").select("id, name, phone_e164").eq("id", h.staff_id).maybeSingle();

  if (action === "remind") {
    if (current) {
      await send(current.phone_e164,
        `Reminder: ${who} is still waiting for a reply (chat ${h.ref_code}, ${waited} min).\n\nChat with them: ${wa(contact.phone_e164)}\n\nReply ACCEPT ${h.ref_code} to take it.`);
    }
    await schedule(2, timeout);
    return;
  }

  if (action === "reassign") {
    const { data: picked } = await db.rpc("next_staff", { t: h.tenant_id });
    const next = picked && (picked as Row).id && (picked as Row).id !== h.staff_id ? (picked as Row) : null;
    if (next) {
      await db.from("handovers").update({ staff_id: next.id, escalated_at: new Date().toISOString() }).eq("id", h.id);
      await send(next.phone_e164,
        `New customer for you: ${who} (waited ${waited} min)\n\nThey wrote:\n${h.summary || "• (no text)"}\n\nChat with them: ${wa(contact.phone_e164)}\n\n` +
        `Reply ACCEPT ${h.ref_code} to take it, and DONE ${h.ref_code} when finished.`);
      if (current) await send(current.phone_e164, `Chat ${h.ref_code} has been passed to ${next.name} because it wasn't accepted.`);
      await schedule(3, timeout);
      return;
    }
  }

  // tell_owner (or reassign found no one else)
  const { data: m } = await db.from("tenant_members").select("user_id").eq("tenant_id", h.tenant_id).eq("role", "owner")
    .order("created_at").limit(1).maybeSingle();
  const { data: owner } = m ? await db.from("profiles").select("phone_e164").eq("id", m.user_id).maybeSingle() : { data: null };
  const ownerPhone = owner?.phone_e164 ? normalize(owner.phone_e164) : null;
  if (ownerPhone && ownerPhone !== channel.phone_e164) {
    await send(ownerPhone,
      `JUZA: ${who} has waited ${waited} minutes and no one on your team has accepted the chat${current ? ` (assigned to ${current.name})` : ""}.\n\nReply to them: ${wa(contact.phone_e164)}`);
  }
}

function normalize(raw: string): string | null {
  let d = raw.replace(/\D/g, "");
  if (d.length === 10 && d.startsWith("0")) d = "254" + d.slice(1);
  if (d.length === 9 && /^[17]/.test(d)) d = "254" + d;
  return d.length >= 8 && d.length <= 15 ? "+" + d : null;
}
