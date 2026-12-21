"use server";
// Phase 2 settings: AI replies, lead questions, follow-up text, bookings, leads, numbers.
// Plan limits are checked here for a clear message, and again by the bot engine.
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { feature, getTenantContext, limit } from "@/lib/tenant";
import type { FormState } from "@/lib/actions";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const done = (ok?: string): FormState => { revalidatePath("/", "layout"); return ok ? { ok } : undefined; };

// ---------------------------------------------------------------- AI replies

export async function saveAi(_: FormState, f: FormData): Promise<FormState> {
  const ctx = await getTenantContext({ allowSetup: true });
  const supabase = await createClient();
  const { error } = await supabase.from("bot_settings").update({
    ai_enabled: f.get("ai_enabled") === "on" && limit(ctx, "ai_replies_month") !== 0,
    ai_notes: str(f, "ai_notes").slice(0, 2000),
  }).eq("tenant_id", ctx.tenant.id);
  if (error) return { error: error.message };
  return done("Saved.");
}

// ---------------------------------------------------------------- lead questions

const DEFAULT_QUESTIONS = [
  { field_key: "name", prompt_en: "What's your name?", prompt_sw: "Jina lako ni nani?", answer_type: "text", is_required: true },
  { field_key: "need", prompt_en: "What are you looking for?", prompt_sw: "Unatafuta nini?", answer_type: "text", is_required: true },
  { field_key: "budget", prompt_en: "What's your budget in shillings?", prompt_sw: "Bajeti yako ni shilingi ngapi?", answer_type: "number", is_required: false },
];

async function leadFlowId(tenantId: string, create: boolean): Promise<string | null> {
  const supabase = await createClient();
  const { data: f } = await supabase.from("flows").select("id").eq("tenant_id", tenantId).eq("kind", "lead_capture")
    .order("created_at").limit(1).maybeSingle();
  if (f || !create) return f?.id ?? null;
  const { data: n, error } = await supabase.from("flows").insert({ tenant_id: tenantId, name: "Lead questions", kind: "lead_capture" }).select("id").single();
  if (error || !n) throw new Error(error?.message ?? "Could not create lead questions");
  await supabase.from("flow_questions").insert(DEFAULT_QUESTIONS.map((q, i) => ({ ...q, tenant_id: tenantId, flow_id: n.id, position: i + 1 })));
  return n.id;
}

export async function setUpLeadQuestions(): Promise<FormState> {
  const ctx = await getTenantContext({ allowSetup: true });
  if (!feature(ctx, "lead_capture")) return { error: "Lead capture is part of Biashara and Wekeza." };
  try { await leadFlowId(ctx.tenant.id, true); } catch (e) { return { error: (e as Error).message }; }
  return done("Lead questions are on: name, need and budget. Edit or add your own below.");
}

export async function saveLeadOptions(_: FormState, f: FormData): Promise<FormState> {
  const ctx = await getTenantContext({ allowSetup: true });
  const supabase = await createClient();
  const { error } = await supabase.from("bot_settings").update({ lead_before_handover: f.get("lead_before_handover") === "on" }).eq("tenant_id", ctx.tenant.id);
  if (error) return { error: error.message };
  return done("Saved.");
}

function parseOptions(raw: string): { label: string; points?: number }[] {
  // "Cash: 30, Loan: 10, Not sure" -> labels with optional points
  return raw.split(/[,\n]/).map((s) => s.trim()).filter(Boolean).slice(0, 9).map((s) => {
    const m = s.match(/^(.*?)(?:\s*[:=]\s*(\d{1,3}))?$/);
    return m && m[2] ? { label: m[1].trim(), points: Math.min(100, Number(m[2])) } : { label: s };
  });
}

export async function addLeadQuestion(_: FormState, f: FormData): Promise<FormState> {
  const ctx = await getTenantContext({ allowSetup: true });
  if (!feature(ctx, "lead_capture")) return { error: "Lead capture is part of Biashara and Wekeza." };
  const prompt = str(f, "prompt_en");
  if (prompt.length < 3) return { error: "Type the question." };
  const type = ["text", "number", "choice", "phone"].includes(str(f, "answer_type")) ? str(f, "answer_type") : "text";
  const options = type === "choice" ? parseOptions(str(f, "options")) : [];
  if (type === "choice" && options.length < 2) return { error: "Add at least two choices, separated by commas." };
  const supabase = await createClient();
  const flowId = await leadFlowId(ctx.tenant.id, true);
  const { data: rows } = await supabase.from("flow_questions").select("position, field_key").eq("flow_id", flowId!);
  const position = Math.max(0, ...(rows ?? []).map((r) => r.position)) + 1;
  if (position > 12) return { error: "Keep it to 12 questions or fewer; long forms make customers stop answering." };
  let key = prompt.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 30) || `q${position}`;
  if ((rows ?? []).some((r) => r.field_key === key)) key = `${key}_${position}`;
  const { error } = await supabase.from("flow_questions").insert({
    tenant_id: ctx.tenant.id, flow_id: flowId, position, field_key: key, prompt_en: prompt.slice(0, 300),
    prompt_sw: str(f, "prompt_sw").slice(0, 300) || null, answer_type: type, options, is_required: f.get("is_required") === "on",
  });
  if (error) return { error: error.message };
  return done("Question added.");
}

export async function updateLeadQuestion(_: FormState, f: FormData): Promise<FormState> {
  const supabase = await createClient();
  const type = str(f, "answer_type");
  const patch: Record<string, unknown> = {
    prompt_en: str(f, "prompt_en").slice(0, 300), prompt_sw: str(f, "prompt_sw").slice(0, 300) || null,
    is_required: f.get("is_required") === "on",
  };
  if (type === "choice") {
    const options = parseOptions(str(f, "options"));
    if (options.length < 2) return { error: "Add at least two choices, separated by commas." };
    patch.options = options;
  }
  const { error } = await supabase.from("flow_questions").update(patch).eq("id", str(f, "id"));
  if (error) return { error: error.message };
  return done("Saved.");
}

export async function removeLeadQuestion(id: string): Promise<void> {
  const supabase = await createClient();
  const { data: q } = await supabase.from("flow_questions").select("flow_id").eq("id", id).single();
  await supabase.from("flow_questions").delete().eq("id", id);
  if (q) {
    // Close the gap so positions stay 1..n
    const { data: rest } = await supabase.from("flow_questions").select("id, position").eq("flow_id", q.flow_id).order("position");
    for (const [i, r] of (rest ?? []).entries()) if (r.position !== i + 1) await supabase.from("flow_questions").update({ position: i + 1 }).eq("id", r.id);
  }
  revalidatePath("/", "layout");
}

/** Adds a menu option that starts lead questions ("Leave your details") or booking ("Book an appointment"). */
export async function addFlowMenuItem(kind: "lead" | "booking"): Promise<FormState> {
  const ctx = await getTenantContext({ allowSetup: true });
  const supabase = await createClient();
  let flowId: string | null;
  if (kind === "lead") {
    if (!feature(ctx, "lead_capture")) return { error: "Lead capture is part of Biashara and Wekeza." };
    flowId = await leadFlowId(ctx.tenant.id, true);
  } else {
    if (!feature(ctx, "bookings")) return { error: "Bookings are part of Wekeza." };
    const { data: f } = await supabase.from("flows").select("id").eq("tenant_id", ctx.tenant.id).eq("kind", "booking").limit(1).maybeSingle();
    flowId = f?.id ?? null;
    if (!flowId) {
      const { data: n, error } = await supabase.from("flows").insert({ tenant_id: ctx.tenant.id, name: "Bookings", kind: "booking" }).select("id").single();
      if (error) return { error: error.message };
      flowId = n.id;
    }
  }
  const { data: rows } = await supabase.from("menu_items").select("position, flow_id").eq("tenant_id", ctx.tenant.id);
  if ((rows ?? []).some((r) => r.flow_id === flowId)) return { ok: "It's already on your menu." };
  const used = new Set((rows ?? []).map((r) => r.position));
  const position = [1, 2, 3, 4, 5, 6, 7, 8, 9].find((n) => !used.has(n));
  if (!position) return { error: "Your menu is full (9 options). Remove one first." };
  const label = kind === "lead" ? ["Leave your details", "Acha maelezo yako"] : ["Book an appointment", "Panga miadi"];
  const { error } = await supabase.from("menu_items").insert({
    tenant_id: ctx.tenant.id, position, label_en: label[0], label_sw: label[1], action: "flow", flow_id: flowId,
  });
  if (error) return { error: error.message };
  return done(`Added "${label[0]}" as option ${position} on your menu.`);
}

// ---------------------------------------------------------------- follow-up text

export async function saveFollowUp(_: FormState, f: FormData): Promise<FormState> {
  const ctx = await getTenantContext({ allowSetup: true });
  const en = str(f, "followup_en");
  if (en.length < 5) return { error: "Write the follow-up message." };
  const supabase = await createClient();
  const { error } = await supabase.from("bot_settings").update({ followup_en: en.slice(0, 500), followup_sw: str(f, "followup_sw").slice(0, 500) })
    .eq("tenant_id", ctx.tenant.id);
  if (error) return { error: error.message };
  return done("Saved.");
}

// ---------------------------------------------------------------- bookings

export async function saveBookingHours(_: FormState, f: FormData): Promise<FormState> {
  const ctx = await getTenantContext({ allowSetup: true });
  if (!feature(ctx, "bookings")) return { error: "Bookings are part of Wekeza." };
  const slots: Record<string, string[]> = {};
  for (const d of ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]) {
    const raw = str(f, d);
    if (!raw) { slots[d] = []; continue; }
    const times = raw.split(/[,\s]+/).filter(Boolean).map((t) => {
      const m = t.match(/^(\d{1,2})(?::|\.)?(\d{2})?$/);
      if (!m || Number(m[1]) > 23 || Number(m[2] ?? 0) > 59) return null;
      return `${m[1].padStart(2, "0")}:${(m[2] ?? "00").padStart(2, "0")}`;
    });
    if (times.some((t) => !t)) return { error: `Check the times for ${d}: use 24-hour times like 09:00, 14:30.` };
    slots[d] = [...new Set(times as string[])].sort().slice(0, 24);
  }
  const minutes = Math.min(480, Math.max(10, Number(str(f, "slot_minutes")) || 60));
  const supabase = await createClient();
  const { error } = await supabase.from("bot_settings").update({ booking_slots: slots, slot_minutes: minutes }).eq("tenant_id", ctx.tenant.id);
  if (error) return { error: error.message };
  return done("Booking times saved.");
}

export async function setBookingState(id: string, state: "confirmed" | "cancelled" | "completed" | "no_show"): Promise<FormState> {
  const supabase = await createClient();
  const { error } = await supabase.from("bookings").update({ state }).eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/dashboard/bookings");
  return { ok: "Updated." };
}

// ---------------------------------------------------------------- leads

export async function setLeadState(id: string, state: "new" | "accepted" | "won" | "lost"): Promise<FormState> {
  const supabase = await createClient();
  const { error } = await supabase.from("leads").update({ state, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/dashboard/leads");
  return { ok: "Updated." };
}

// ---------------------------------------------------------------- numbers

export async function renameNumber(_: FormState, f: FormData): Promise<FormState> {
  const supabase = await createClient();
  const name = str(f, "display_name").slice(0, 60);
  if (!name) return { error: "Give the number a name, like the branch it serves." };
  const { error } = await supabase.from("channels").update({ display_name: name }).eq("id", str(f, "id"));
  if (error) return { error: error.message };
  return done("Saved.");
}
