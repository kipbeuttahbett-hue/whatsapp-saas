import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { feature, getTenantContext } from "@/lib/tenant";
import { displayPhone } from "@/lib/phone";
import { LEAD_STATE, type LeadRow } from "@/lib/leads";
import { Card } from "@/components/ui";
import { Loading } from "@/components/Loading";
import { LeadStatus } from "./LeadStatus";

export const metadata: Metadata = { title: "Leads" };
type Props = { searchParams: Promise<{ t?: string }> };
const TEMP: Record<string, string> = { hot: "bg-alert/10 text-alert", warm: "bg-warn/10 text-warn", cold: "bg-line text-ink-soft" };
const date = (iso: string) => new Date(iso).toLocaleDateString("en-KE", { timeZone: "Africa/Nairobi", day: "numeric", month: "short" });

export default function LeadsPage(props: Props) {
  return <Suspense fallback={<Loading />}><Leads {...props} /></Suspense>;
}

async function Leads({ searchParams }: Props) {
  const { t } = await searchParams;
  const ctx = await getTenantContext();
  if (!feature(ctx, "lead_capture")) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <h1 className="text-xl font-semibold">Leads</h1>
        <Card><p className="text-sm text-ink-soft">On Biashara and Wekeza, the bot asks customers for their name, what they need and their budget, and saves them here.
          <Link className="ml-1 font-semibold text-brand" href="/dashboard/settings">Change plan</Link></p></Card>
      </div>
    );
  }
  const supabase = await createClient();
  let q = supabase.from("leads").select("id, created_at, score, temperature, state, answers, conversation_id, contacts(name, phone_e164)")
    .eq("tenant_id", ctx.tenant.id).order("created_at", { ascending: false }).limit(200);
  if (t && ["hot", "warm", "cold"].includes(t)) q = q.eq("temperature", t);
  const { data } = await q;
  const leads = (data ?? []) as unknown as LeadRow[];
  const canExport = (ctx.plan?.limits?.export ?? "none") !== "none";
  const tab = (href: string, label: string, on: boolean) =>
    <Link href={href} className={`rounded-md px-3 py-1.5 text-sm font-semibold ${on ? "bg-ink text-white" : "text-ink-soft hover:text-ink"}`}>{label}</Link>;

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Leads</h1>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex gap-1 rounded-lg border border-line bg-white p-1">
            {tab("/dashboard/leads", "All", !t)}{tab("/dashboard/leads?t=hot", "Hot", t === "hot")}{tab("/dashboard/leads?t=warm", "Warm", t === "warm")}{tab("/dashboard/leads?t=cold", "Cold", t === "cold")}
          </div>
          {canExport && <a href="/dashboard/leads/export" className="rounded-lg border border-line bg-white px-3 py-2 text-sm font-semibold hover:border-brand">Download CSV</a>}
        </div>
      </div>
      <Card className="!p-0">
        {leads.length === 0 ? (
          <p className="p-6 text-sm text-ink-soft">No leads yet. Turn on lead questions in <Link className="font-semibold text-brand" href="/dashboard/bot#leads">Bot replies</Link>; leads appear here when customers answer them.</p>
        ) : (
          <ul className="divide-y divide-line">
            {leads.map((l) => {
              const a = l.answers ?? {};
              const name = String(a.name ?? l.contacts?.name ?? "") || displayPhone(l.contacts?.phone_e164 ?? "");
              const details = Object.entries(a).filter(([k]) => k !== "name")
                .map(([k, v]) => `${k.replace(/_/g, " ")}: ${typeof v === "number" ? v.toLocaleString("en-KE") : v}`).join(" · ");
              return (
                <li key={l.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{name}
                      {l.temperature && <span className={`ml-2 rounded px-1.5 py-0.5 text-[11px] font-semibold ${TEMP[l.temperature]}`}>{l.temperature}</span>}</p>
                    <p className="text-xs text-ink-soft">{l.contacts?.phone_e164 ? displayPhone(l.contacts.phone_e164) : ""} · {date(l.created_at)}</p>
                    {details && <p className="mt-1 text-sm text-ink-soft">{details}</p>}
                  </div>
                  <div className="flex items-center gap-3">
                    {l.conversation_id && <Link href={`/dashboard/chats/${l.conversation_id}`} className="text-xs font-semibold text-brand">Chat</Link>}
                    <LeadStatus id={l.id} state={l.state} options={LEAD_STATE} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
