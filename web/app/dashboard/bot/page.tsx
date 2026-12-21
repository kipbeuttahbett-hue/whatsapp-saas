import type { Metadata } from "next";
import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext, limit } from "@/lib/tenant";
import { Card } from "@/components/ui";
import { Loading } from "@/components/Loading";
import { FaqEditor, HoursEditor, MenuEditor, MessagesEditor, TestNumbersEditor } from "@/components/editors";

export const metadata: Metadata = { title: "Bot replies" };

export default function BotPage() {
  return <Suspense fallback={<Loading />}><Bot /></Suspense>;
}

async function Bot() {
  const ctx = await getTenantContext();
  const supabase = await createClient();
  const tid = ctx.tenant.id;
  const [{ data: settings }, { data: menu }, { data: faqs }] = await Promise.all([
    supabase.from("bot_settings").select("*").eq("tenant_id", tid).single(),
    supabase.from("menu_items").select("*").eq("tenant_id", tid),
    supabase.from("faqs").select("*").eq("tenant_id", tid).order("sort_order").order("created_at"),
  ]);
  const section = (id: string, title: string, hint: string, body: React.ReactNode) => (
    <Card><h2 id={id} className="font-semibold">{title}</h2><p className="mb-4 text-sm text-ink-soft">{hint}</p>{body}</Card>
  );
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <h1 className="text-xl font-semibold">Bot replies</h1>
      <nav className="flex flex-wrap gap-3 text-sm font-semibold text-brand">
        <a href="#menu">Menu</a><a href="#faqs">Questions</a><a href="#messages">Messages</a><a href="#hours">Opening hours</a><a href="#test">Test numbers</a>
      </nav>
      {section("menu", "Menu", "The numbered list customers see. They reply with a number.", <MenuEditor items={menu ?? []} />)}
      {section("faqs", "Questions and answers", "The bot answers these when a customer asks in their own words.", <FaqEditor faqs={faqs ?? []} max={limit(ctx, "faqs")} />)}
      {section("messages", "Messages", "Welcome, privacy notice, closed and fallback messages, and handover timing.", <MessagesEditor s={settings ?? {}} />)}
      {section("hours", "Opening hours", "Outside these hours the bot still replies, with your closed message first.", <HoursEditor hours={ctx.tenant.business_hours} />)}
      {section("test", "Test numbers", ctx.tenant.is_live ? "Your bot is live. Saving test numbers pauses it for everyone else until you go live again." : "While these are set, only these numbers get replies.", <TestNumbersEditor numbers={ctx.tenant.test_numbers ?? []} />)}
    </div>
  );
}
