import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext, kes } from "@/lib/tenant";
import { Card, Notice } from "@/components/ui";
import { Loading } from "@/components/Loading";
import { PayButton } from "@/components/PayButton";
import { ForgetCard } from "./ForgetCard";

export const metadata: Metadata = { title: "Billing" };
const date = (iso?: string | null) => iso ? new Date(iso).toLocaleDateString("en-KE", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", year: "numeric" }) : "";
const STATE: Record<string, { label: string; tone: "ok" | "warn" | "error" | "info" }> = {
  active: { label: "Active", tone: "ok" },
  grace: { label: "Payment overdue", tone: "warn" },
  paused: { label: "Paused: not paid", tone: "error" },
  pending_payment: { label: "Waiting for first payment", tone: "info" },
  cancelled: { label: "Cancelled", tone: "error" },
};

export default function BillingPage() {
  return <Suspense fallback={<Loading />}><Billing /></Suspense>;
}

async function Billing() {
  const ctx = await getTenantContext();
  const supabase = await createClient();
  const sub = ctx.subscription;
  const [{ data: invoices }, { data: open }] = await Promise.all([
    supabase.from("invoices").select("id, number, description, amount_kes, state, period_start, period_end, paid_at, due_at")
      .eq("tenant_id", ctx.tenant.id).neq("state", "void").order("created_at", { ascending: false }).limit(24),
    supabase.from("invoices").select("amount_kes, due_at, number").eq("tenant_id", ctx.tenant.id).eq("state", "open")
      .order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const st = STATE[sub.state] ?? STATE.pending_payment;
  const { data: pending } = sub.pending_plan_code
    ? await supabase.from("plans").select("name, price_month_kes, price_year_kes").eq("code", sub.pending_plan_code).single()
    : { data: null };
  const upgrading = Boolean(pending && pending.price_month_kes > ctx.plan.price_month_kes && ["active", "grace"].includes(sub.state));
  const nextInterval = sub.pending_interval ?? sub.interval;
  const price = upgrading && pending
    ? (nextInterval === "year" ? pending.price_year_kes : pending.price_month_kes)
    : sub.interval === "year" ? ctx.plan.price_year_kes : ctx.plan.price_month_kes;
  const mustPay = ["grace", "paused", "pending_payment"].includes(sub.state) || Boolean(open) || upgrading;
  const canPay = ["owner", "manager"].includes(ctx.role);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <h1 className="text-xl font-semibold">Billing</h1>

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-sm text-ink-soft">Your plan</p>
            <p className="font-display text-lg font-semibold">{ctx.plan.name} · {kes(price)} per {sub.interval}</p>
            {sub.current_period_end && sub.state === "active" && <p className="mt-1 text-sm text-ink-soft">Paid until {date(sub.current_period_end)}</p>}
            {sub.state === "grace" && <p className="mt-1 text-sm text-warn">Your bot keeps running until {date(sub.grace_ends_at)}. Pay before then to avoid a pause.</p>}
          </div>
          <Notice tone={st.tone}>{st.label}</Notice>
        </div>
      </Card>

      {mustPay && (
        <Card>
          <h2 className="mb-1 font-semibold">{sub.state === "paused" ? "Pay to switch your bot back on" : upgrading ? `Pay to switch to ${pending?.name} now` : "Amount due"}</h2>
          <p className="mb-4 text-sm text-ink-soft">
            {kes(open?.amount_kes ?? price)}{open?.due_at ? `, due ${date(open.due_at)}` : ""}{open?.number ? ` (invoice ${open.number})` : ""}
          </p>
          {canPay ? <PayButton tenantId={ctx.tenant.id} amount={kes(open?.amount_kes ?? price)} offerCard={!sub.auto_renew_card} />
            : <p className="text-sm text-ink-soft">Ask the business owner to pay.</p>}
        </Card>
      )}

      <Card>
        <h2 className="mb-1 font-semibold">Automatic renewal</h2>
        {sub.auto_renew_card && sub.card_label ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-ink-soft">We charge your {sub.card_label} on each renewal date and send you a receipt on WhatsApp.</p>
            {ctx.role === "owner" && <ForgetCard tenantId={ctx.tenant.id} />}
          </div>
        ) : (
          <p className="text-sm text-ink-soft">Off. We'll send you a WhatsApp reminder 3 days before each renewal with a link to pay by M-Pesa or card.
            To turn it on, tick "renew automatically" the next time you pay by card.</p>
        )}
      </Card>

      <Card>
        <h2 className="mb-3 font-semibold">Invoices and receipts</h2>
        {(invoices ?? []).length === 0 ? <p className="text-sm text-ink-soft">No invoices yet.</p> : (
          <div className="-mx-2 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-ink-soft">
                <tr><th className="px-2 py-2 font-medium">Invoice</th><th className="px-2 py-2 font-medium">Period</th><th className="px-2 py-2 text-right font-medium">Amount</th><th className="px-2 py-2 font-medium">Status</th><th /></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {(invoices ?? []).map((i) => (
                  <tr key={i.id}>
                    <td className="px-2 py-2.5 font-medium">{i.number}</td>
                    <td className="px-2 py-2.5 text-ink-soft">{date(i.period_start)} to {date(i.period_end)}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{kes(i.amount_kes)}</td>
                    <td className="px-2 py-2.5">{i.state === "paid" ? <span className="text-live">Paid {date(i.paid_at)}</span> : <span className="text-warn">Unpaid</span>}</td>
                    <td className="px-2 py-2.5 text-right">{i.state === "paid" && <Link className="font-semibold text-brand" href={`/dashboard/billing/receipt/${i.id}`}>Receipt</Link>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
