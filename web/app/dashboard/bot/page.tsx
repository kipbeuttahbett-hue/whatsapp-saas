import type { Metadata } from "next";
import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { feature, getTenantContext, limit } from "@/lib/tenant";
import { Card } from "@/components/ui";
import { Loading } from "@/components/Loading";
import { FaqEditor, HoursEditor, MenuEditor, MessagesEditor, TestNumbersEditor } from "@/components/editors";
import { AiEditor, BookingHoursEditor, FollowUpEditor, LeadQuestionsEditor } from "@/components/phase2";

export const metadata: Metadata = { title: "Bot replies" };

export default function BotPage() {
  return <Suspense fallback={<Loading />}><Bot /></Suspense>;
}

async function Bot() {
  const ctx = await getTenantContext();
  const supabase = await createClient();
  const tid = ctx.tenant.id;
  const month = new Date().toISOString().slice(0, 8) + "01";
  const [{ data: settings }, { data: menu }, { data: faqs }, { data: usage }, { data: leadFlow }] = await Promise.all([
    supabase.from("bot_settings").select("*").eq("tenant_id", tid).single(),
    supabase.from("menu_items").select("*").eq("tenant_id", tid),
    supabase.from("faqs").select("*").eq("tenant_id", tid).order("sort_order").order("created_at"),
    supabase.from("usage_counters").select("ai_replies").eq("tenant_id", tid).eq("month", month).maybeSingle(),
    supabase.from("flows").select("id").eq("tenant_id", tid).eq("kind", "lead_capture").order("created_at").limit(1).maybeSingle(),
  ]);
  const { data: questions } = leadFlow
    ? await supabase.from("flow_questions").select("*").eq("flow_id", leadFlow.id).order("position")
    : { data: [] };
  const upgrade = (what: string, plan: string) => <p className="text-sm text-ink-soft">{what} are part of {plan}. <a className="font-semibold text-brand" href="/dashboard/settings">Change plan</a></p>;
  const section = (id: string, title: string, hint: string, body: React.ReactNode) => (
    <Card><h2 id={id} className="font-semibold">{title}</h2><p className="mb-4 text-sm text-ink-soft">{hint}</p>{body}</Card>
  );
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <h1 className="text-xl font-semibold">Bot replies</h1>
      <nav className="flex flex-wrap gap-3 text-sm font-semibold text-brand">
        <a href="#menu">Menu</a><a href="#faqs">Questions</a><a href="#ai">AI replies</a><a href="#leads">Lead questions</a><a href="#followups">Follow-ups</a><a href="#bookings">Bookings</a><a href="#messages">Messages</a><a href="#hours">Opening hours</a><a href="#test">Test numbers</a>
      </nav>
      {section("menu", "Menu", "The numbered list customers see. They reply with a number.", <MenuEditor items={menu ?? []} />)}
      {section("faqs", "Questions and answers", "The bot answers these when a customer asks in their own words.", <FaqEditor faqs={faqs ?? []} max={limit(ctx, "faqs")} />)}
      {section("ai", "AI replies", "For questions your menu and answers don't cover.",
        <AiEditor enabled={settings?.ai_enabled === true} notes={settings?.ai_notes ?? ""} used={usage?.ai_replies ?? 0} cap={limit(ctx, "ai_replies_month")} />)}
      {section("leads", "Lead questions", "Collect name, need, budget and your own questions, and save them as leads.",
        feature(ctx, "lead_capture") ? <LeadQuestionsEditor questions={questions ?? []} hasFlow={Boolean(leadFlow)} before={settings?.lead_before_handover !== false} /> : upgrade("Lead questions", "Biashara and Wekeza"))}
      {section("followups", "Follow-ups", "A nudge for customers who stop halfway through your questions.",
        limit(ctx, "follow_ups") > 0 ? <FollowUpEditor en={settings?.followup_en ?? ""} sw={settings?.followup_sw ?? ""} count={limit(ctx, "follow_ups")} /> : upgrade("Follow-ups", "Biashara and Wekeza"))}
      {section("bookings", "Bookings", "Customers pick a free day and time in the chat and get reminders.",
        feature(ctx, "bookings") ? <BookingHoursEditor slots={settings?.booking_slots ?? {}} minutes={settings?.slot_minutes ?? 60} /> : upgrade("Bookings", "Wekeza"))}
      {section("messages", "Messages", "Welcome, privacy notice, closed and fallback messages, and handover timing.", <MessagesEditor s={settings ?? {}} />)}
      {section("hours", "Opening hours", "Outside these hours the bot still replies, with your closed message first.", <HoursEditor hours={ctx.tenant.business_hours} />)}
      {section("test", "Test numbers", ctx.tenant.is_live ? "Your bot is live. Saving test numbers pauses it for everyone else until you go live again." : "While these are set, only these numbers get replies.", <TestNumbersEditor numbers={ctx.tenant.test_numbers ?? []} />)}
    </div>
  );
}
