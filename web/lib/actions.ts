"use server";
// Server actions for setup and bot management. They run with the user's session, so RLS
// decides what each person may change. Privileged steps (WhatsApp linking, payments) go
// through the wa-inbound Edge Function instead.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant";
import { normalizePhone } from "@/lib/phone";
import { AWAY_EN, AWAY_SW, CONSENT_EN, CONSENT_SW, DAYS, FALLBACK_EN, FALLBACK_SW, TEMPLATES } from "@/lib/templates";

export type FormState = { error?: string; ok?: string } | undefined;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

function done(path: string, ok?: string): FormState {
  revalidatePath(path, "layout");
  return ok ? { ok } : undefined;
}

// ---------------------------------------------------------------- setup flow

export async function createBusiness(_: FormState, f: FormData): Promise<FormState> {
  const name = str(f, "name");
  const industry = str(f, "industry") || "general";
  const plan = str(f, "plan");
  const interval = str(f, "interval") === "year" ? "year" : "month";
  if (name.length < 2) return { error: "Enter your business name." };
  if (!plan) return { error: "Choose a plan." };

  const supabase = await createClient();
  const { data: tenantId, error } = await supabase.rpc("create_tenant", {
    p_name: name, p_industry: industry, p_plan: plan, p_interval: interval,
  });
  if (error) return { error: error.message };

  const t = TEMPLATES[industry] ?? TEMPLATES.general;
  const lang = str(f, "language") === "sw" ? "sw" : "en";
  await supabase.from("tenants").update({ location: str(f, "location") || null, default_language: lang, setup_step: 2 }).eq("id", tenantId);
  await supabase.from("bot_settings").update({
    welcome_en: t.welcome_en.replace("{business}", name), welcome_sw: t.welcome_sw.replace("{business}", name),
    consent_en: CONSENT_EN, consent_sw: CONSENT_SW, away_en: AWAY_EN, away_sw: AWAY_SW,
    fallback_en: FALLBACK_EN, fallback_sw: FALLBACK_SW,
  }).eq("tenant_id", tenantId);
  await supabase.from("menu_items").insert(t.menu.map((m, i) => ({
    tenant_id: tenantId, position: i + 1, label_en: m.label_en, label_sw: m.label_sw, action: m.action,
    answer_en: m.answer_en ?? null, answer_sw: m.answer_sw ?? null,
  })));
  await supabase.from("faqs").insert(t.faqs.map((q, i) => ({ tenant_id: tenantId, sort_order: i, ...q })));
  redirect("/setup");
}

export async function goToStep(step: number): Promise<void> {
  const ctx = await getTenantContext({ allowSetup: true });
  const supabase = await createClient();
  if (step >= 1 && step <= 7) await supabase.from("tenants").update({ setup_step: step }).eq("id", ctx.tenant.id);
  revalidatePath("/setup");
  redirect(step >= 7 ? "/dashboard" : "/setup");
}

// ---------------------------------------------------------------- staff

export async function addStaff(_: FormState, f: FormData): Promise<FormState> {
  const ctx = await getTenantContext({ allowSetup: true });
  const name = str(f, "name");
  const phone = normalizePhone(str(f, "phone"));
  if (!name) return { error: "Enter the staff member's name." };
  if (!phone) return { error: "Enter a valid phone number, e.g. 0712 345 678." };
  if (ctx.channel?.phone_e164 === phone) return { error: "That is the bot's own number. Use the staff member's personal WhatsApp number." };
  const supabase = await createClient();
  const { error } = await supabase.from("staff").insert({ tenant_id: ctx.tenant.id, name, phone_e164: phone });
  if (error) return { error: error.code === "23505" ? "That number is already on your team." : error.message };
  return done("/", `${name} added.`);
}

export async function setStaffActive(id: string, active: boolean): Promise<void> {
  const supabase = await createClient();
  await supabase.from("staff").update({ is_active: active }).eq("id", id);
  revalidatePath("/", "layout");
}

export async function removeStaff(id: string): Promise<void> {
  const supabase = await createClient();
  await supabase.from("staff").delete().eq("id", id);
  revalidatePath("/", "layout");
}

// ---------------------------------------------------------------- bot messages and hours

export async function saveMessages(_: FormState, f: FormData): Promise<FormState> {
  const ctx = await getTenantContext({ allowSetup: true });
  const supabase = await createClient();
  const fields = ["welcome_en", "welcome_sw", "consent_en", "consent_sw", "away_en", "away_sw", "fallback_en", "fallback_sw"];
  const patch: Record<string, string | number> = {};
  for (const k of fields) if (f.has(k)) patch[k] = str(f, k);
  if (f.has("handover_timeout_min")) {
    const m = Number(str(f, "handover_timeout_min"));
    patch.handover_timeout_min = Number.isFinite(m) ? Math.min(1440, Math.max(5, Math.round(m))) : 30;
  }
  if (f.has("handover_pause_hrs")) {
    const h = Number(str(f, "handover_pause_hrs"));
    patch.handover_pause_hrs = Number.isFinite(h) ? Math.min(168, Math.max(1, Math.round(h))) : 48;
  }
  if (patch.welcome_en === "") return { error: "The welcome message can't be empty." };
  const { error } = await supabase.from("bot_settings").update(patch).eq("tenant_id", ctx.tenant.id);
  if (error) return { error: error.message };
  return done("/", "Saved.");
}

export async function saveHours(_: FormState, f: FormData): Promise<FormState> {
  const ctx = await getTenantContext({ allowSetup: true });
  const hours: Record<string, [string, string][]> = {};
  if (str(f, "mode") !== "always") {
    for (const d of DAYS) {
      if (f.get(`${d.key}_open`) !== "on") { hours[d.key] = []; continue; }
      const from = str(f, `${d.key}_from`) || "08:00";
      const to = str(f, `${d.key}_to`) || "18:00";
      if (to <= from) return { error: `${d.label}: closing time must be after opening time.` };
      hours[d.key] = [[from, to]];
    }
  }
  const supabase = await createClient();
  const { error } = await supabase.from("tenants").update({ business_hours: hours }).eq("id", ctx.tenant.id);
  if (error) return { error: error.message };
  return done("/", "Opening hours saved.");
}

// ---------------------------------------------------------------- menu

export async function addMenuItem(_: FormState, f: FormData): Promise<FormState> {
  const ctx = await getTenantContext({ allowSetup: true });
  const supabase = await createClient();
  const { data: rows } = await supabase.from("menu_items").select("position").eq("tenant_id", ctx.tenant.id);
  const used = new Set((rows ?? []).map((r) => r.position));
  const position = [1, 2, 3, 4, 5, 6, 7, 8, 9].find((n) => !used.has(n));
  if (!position) return { error: "The menu can hold 9 items. Remove one first." };
  const action = str(f, "action") === "handover" ? "handover" : "answer";
  const label = str(f, "label_en");
  if (!label) return { error: "Enter the menu label." };
  if (action === "answer" && !str(f, "answer_en")) return { error: "Enter the answer the bot sends." };
  const { error } = await supabase.from("menu_items").insert({
    tenant_id: ctx.tenant.id, position, label_en: label, label_sw: str(f, "label_sw") || null, action,
    answer_en: action === "answer" ? str(f, "answer_en") : null, answer_sw: action === "answer" ? str(f, "answer_sw") || null : null,
  });
  if (error) return { error: error.message };
  return done("/", "Menu item added.");
}

export async function updateMenuItem(_: FormState, f: FormData): Promise<FormState> {
  const supabase = await createClient();
  const { error } = await supabase.from("menu_items").update({
    label_en: str(f, "label_en"), label_sw: str(f, "label_sw") || null,
    answer_en: str(f, "answer_en") || null, answer_sw: str(f, "answer_sw") || null,
  }).eq("id", str(f, "id"));
  if (error) return { error: error.message };
  return done("/", "Saved.");
}

export async function removeMenuItem(id: string): Promise<void> {
  const supabase = await createClient();
  await supabase.from("menu_items").delete().eq("id", id);
  revalidatePath("/", "layout");
}

// ---------------------------------------------------------------- Q&As

export async function addFaq(_: FormState, f: FormData): Promise<FormState> {
  const ctx = await getTenantContext({ allowSetup: true });
  const question = str(f, "question");
  const answer = str(f, "answer_en");
  if (!question || !answer) return { error: "Enter both the question and the answer." };
  const keywords = str(f, "keywords").split(",").map((k) => k.trim().toLowerCase()).filter(Boolean).slice(0, 12);
  const supabase = await createClient();
  const { error } = await supabase.from("faqs").insert({
    tenant_id: ctx.tenant.id, question, answer_en: answer, answer_sw: str(f, "answer_sw") || null, keywords,
  });
  if (error) return { error: error.message.startsWith("Your plan allows") ? error.message : error.message };
  return done("/", "Question added.");
}

export async function updateFaq(_: FormState, f: FormData): Promise<FormState> {
  const keywords = str(f, "keywords").split(",").map((k) => k.trim().toLowerCase()).filter(Boolean).slice(0, 12);
  const supabase = await createClient();
  const { error } = await supabase.from("faqs").update({
    question: str(f, "question"), answer_en: str(f, "answer_en"), answer_sw: str(f, "answer_sw") || null, keywords,
  }).eq("id", str(f, "id"));
  if (error) return { error: error.message };
  return done("/", "Saved.");
}

export async function removeFaq(id: string): Promise<void> {
  const supabase = await createClient();
  await supabase.from("faqs").delete().eq("id", id);
  revalidatePath("/", "layout");
}

// ---------------------------------------------------------------- test mode and going live

export async function saveTestNumbers(_: FormState, f: FormData): Promise<FormState> {
  const ctx = await getTenantContext({ allowSetup: true });
  const raw = str(f, "numbers").split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
  const nums = raw.map(normalizePhone);
  if (nums.some((n) => !n)) return { error: "One of the numbers isn't valid. Use the format 0712 345 678." };
  if (nums.length > 5) return { error: "Add up to 5 test numbers." };
  const supabase = await createClient();
  const { error } = await supabase.from("tenants").update({ test_numbers: nums, is_live: false }).eq("id", ctx.tenant.id);
  if (error) return { error: error.message };
  return done("/", nums.length ? "Test mode on: the bot only answers these numbers." : "Test numbers cleared.");
}

export async function setLive(live: boolean): Promise<FormState> {
  const ctx = await getTenantContext({ allowSetup: true });
  if (live && ctx.channel?.state !== "connected") return { error: "Connect your WhatsApp number first." };
  if (live && !["active", "grace"].includes(ctx.subscription.state)) return { error: "Your subscription isn't active. Pay your invoice to go live." };
  const supabase = await createClient();
  const patch = live ? { is_live: true, test_numbers: [], setup_step: Math.max(7, ctx.tenant.setup_step) } : { is_live: false };
  const { error } = await supabase.from("tenants").update(patch).eq("id", ctx.tenant.id);
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  if (live && ctx.tenant.setup_step < 7) redirect("/dashboard?welcome=1");
  return { ok: live ? "Your bot is live." : "Your bot is paused. Customers get no replies until you switch it back on." };
}

// ---------------------------------------------------------------- business details

export async function saveBusiness(_: FormState, f: FormData): Promise<FormState> {
  const ctx = await getTenantContext();
  const name = str(f, "name");
  if (name.length < 2) return { error: "Enter your business name." };
  const supabase = await createClient();
  const { error } = await supabase.from("tenants").update({
    name, location: str(f, "location") || null, default_language: str(f, "language") === "sw" ? "sw" : "en",
  }).eq("id", ctx.tenant.id);
  if (error) return { error: error.message };
  return done("/", "Saved.");
}

// ---------------------------------------------------------------- suggested questions

export type Suggestion = { question: string; answer_en: string; answer_sw: string; keywords: string[] };
export type SuggestState = { error?: string; faqs?: Suggestion[]; source?: string } | undefined;

export async function suggestFaqs(_: SuggestState, f: FormData): Promise<SuggestState> {
  const ctx = await getTenantContext({ allowSetup: true });
  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return { error: "Please log in again." };
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/assist/suggest-faqs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}`, apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY! },
      body: JSON.stringify({ tenant_id: ctx.tenant.id, description: str(f, "description") }),
      cache: "no-store",
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { error: body.error ?? "We couldn't get suggestions. Try again." };
    return { faqs: body.faqs ?? [], source: body.source };
  } catch {
    return { error: "We couldn't reach the server. Check your internet and try again." };
  }
}

export async function addSuggestedFaqs(items: Suggestion[]): Promise<FormState> {
  const ctx = await getTenantContext({ allowSetup: true });
  const supabase = await createClient();
  let added = 0;
  for (const q of items.slice(0, 20)) {
    const { error } = await supabase.from("faqs").insert({
      tenant_id: ctx.tenant.id, question: q.question.slice(0, 200), answer_en: q.answer_en.slice(0, 700),
      answer_sw: q.answer_sw?.slice(0, 700) || null, keywords: (q.keywords ?? []).slice(0, 12),
    });
    if (error) {
      revalidatePath("/", "layout");
      return added ? { ok: `Added ${added}. ${error.message}` } : { error: error.message };
    }
    added++;
  }
  revalidatePath("/", "layout");
  return { ok: `Added ${added} question${added === 1 ? "" : "s"}. Replace anything in [brackets] with your real details.` };
}

// ---------------------------------------------------------------- chats

export async function handBack(conversationId: string): Promise<FormState> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("hand_back_to_bot", { conv: conversationId });
  if (error) return { error: error.message };
  revalidatePath("/dashboard/chats", "layout");
  return { ok: "The bot is answering this customer again." };
}

// ---------------------------------------------------------------- plan and subscription

export async function changePlan(_: FormState, f: FormData): Promise<FormState> {
  const ctx = await getTenantContext();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("change_plan", {
    t: ctx.tenant.id, p_plan: str(f, "plan"), p_interval: str(f, "interval") === "year" ? "year" : "month",
  });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  if (data === "pay_now") redirect("/dashboard/billing?upgrade=1");
  return {
    ok: data === "next_renewal" ? "Your plan changes at your next renewal. Until then you keep your current plan."
      : data === "unchanged" ? "No change: that's already your plan." : "Plan changed.",
  };
}

export async function cancelSubscription(): Promise<FormState> {
  const ctx = await getTenantContext();
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_subscription", { t: ctx.tenant.id });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { ok: "Cancelled. Your bot keeps working until the end of the period you've paid for." };
}

export async function resumeSubscription(): Promise<FormState> {
  const ctx = await getTenantContext();
  const supabase = await createClient();
  const { error } = await supabase.rpc("resume_subscription", { t: ctx.tenant.id });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { ok: "Your subscription will continue." };
}
