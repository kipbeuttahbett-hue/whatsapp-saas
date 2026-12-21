import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Loading } from "@/components/Loading";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext, kes } from "@/lib/tenant";
import { Card, Notice } from "@/components/ui";
import { LiveSwitch } from "./LiveSwitch";

export const metadata: Metadata = { title: "Dashboard" };

type Props = { searchParams: Promise<{ welcome?: string }> };

export default function DashboardHome(props: Props) {
  return <Suspense fallback={<Loading />}><Home {...props} /></Suspense>;
}

async function Home({ searchParams }: Props) {
  const { welcome } = await searchParams;
  const ctx = await getTenantContext();
  const supabase = await createClient();
  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  const [chats, inbound, handovers, open] = await Promise.all([
    supabase.from("conversations").select("id", { count: "exact", head: true }).eq("tenant_id", ctx.tenant.id).gte("last_inbound_at", since),
    supabase.from("messages").select("id", { count: "exact", head: true }).eq("tenant_id", ctx.tenant.id).eq("direction", "in").gte("created_at", since),
    supabase.from("handovers").select("id", { count: "exact", head: true }).eq("tenant_id", ctx.tenant.id).gte("created_at", since),
    supabase.from("handovers").select("id", { count: "exact", head: true }).eq("tenant_id", ctx.tenant.id).in("state", ["assigned", "reassigned", "escalated"]),
  ]);
  const linked = ctx.channel?.state === "connected";
  const sub = ctx.subscription;
  const testing = !ctx.tenant.is_live && (ctx.tenant.test_numbers ?? []).length > 0;

  const stats = [
    { label: "Chats this week", value: chats.count ?? 0 },
    { label: "Customer messages", value: inbound.count ?? 0 },
    { label: "Passed to your team", value: handovers.count ?? 0 },
    { label: "Waiting for staff", value: open.count ?? 0 },
  ];

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {welcome && <Notice tone="ok">Your bot is live. Customers who message your number now get instant replies.</Notice>}
      {sub.state === "grace" && <Notice tone="warn">Your subscription has ended. Pay by {new Date(sub.grace_ends_at).toLocaleDateString("en-KE")} to keep your bot running. <Link href="/dashboard/billing" className="font-semibold underline">Pay now</Link></Notice>}
      {sub.state === "paused" && <Notice tone="error">Your bot is paused because the subscription ended. <Link href="/dashboard/billing" className="font-semibold underline">Pay to switch it back on</Link></Notice>}
      {!linked && <Notice tone="error">Your WhatsApp number isn't linked, so the bot can't reply. <Link href="/dashboard/settings" className="font-semibold underline">Link it again</Link></Notice>}

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold">{ctx.tenant.name}</h1>
            <p className="mt-1 flex items-center gap-2 text-sm">
              <span className={`inline-block h-2 w-2 rounded-full ${ctx.tenant.is_live && linked ? "bg-live" : "bg-warn"}`} />
              {ctx.tenant.is_live && linked ? "Bot is live" : testing ? "Test mode: replying to your test numbers only" : "Bot is paused"}
            </p>
            <p className="mt-1 text-xs text-ink-soft">{ctx.plan.name} plan · {kes(sub.interval === "year" ? ctx.plan.price_year_kes : ctx.plan.price_month_kes)} per {sub.interval}</p>
          </div>
          <LiveSwitch live={ctx.tenant.is_live} />
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {stats.map((s) => (
          <Card key={s.label} className="!p-4">
            <p className="font-display text-2xl font-semibold">{s.value}</p>
            <p className="text-xs text-ink-soft">{s.label}</p>
          </Card>
        ))}
      </div>
    </div>
  );
}
