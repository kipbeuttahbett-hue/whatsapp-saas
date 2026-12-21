import type { Metadata } from "next";
import { Suspense } from "react";
import { confirmPayment } from "@/lib/billing";
import { createClient } from "@/lib/supabase/server";
import { Card, LinkButton, Logo, Notice } from "@/components/ui";
import { Loading } from "@/components/Loading";

export const metadata: Metadata = { title: "Payment" };
type Props = { searchParams: Promise<{ reference?: string; trxref?: string }> };

export default function ReturnPage(props: Props) {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center"><Logo /></div>
        <Card><Suspense fallback={<Loading label="Confirming your payment…" />}><Result {...props} /></Suspense></Card>
      </div>
    </main>
  );
}

async function Result({ searchParams }: Props) {
  const p = await searchParams;
  const reference = p.reference ?? p.trxref ?? "";
  const supabase = await createClient();
  const { data: t } = await supabase.from("tenant_members").select("tenants(setup_step)").limit(1).maybeSingle();
  const inSetup = ((t?.tenants as any)?.setup_step ?? 7) < 7;
  const next = inSetup ? "/setup" : "/dashboard/billing";

  if (!reference) return <><Notice tone="warn">We couldn't find a payment to confirm.</Notice><div className="mt-5"><LinkButton href={next}>Continue</LinkButton></div></>;
  const r = await confirmPayment(reference);
  const paid = ["paid", "duplicate", "already_paid"].includes(r.result ?? "");
  const pending = ["pending", "ongoing", "processing", "queued"].includes(r.result ?? "");

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold">{paid ? "Payment received" : pending ? "Waiting for your payment" : "Payment not completed"}</h1>
      {paid && <Notice tone="ok">Thank you. Your plan is active and your receipt is on the billing page.</Notice>}
      {pending && <Notice tone="info">If you got an M-Pesa prompt, enter your PIN. This page updates when you refresh it, and we'll also confirm on WhatsApp.</Notice>}
      {r.result === "underpaid" && <Notice tone="warn">The amount paid was less than the invoice. Please pay the balance or contact support.</Notice>}
      {!paid && !pending && r.result !== "underpaid" && <Notice tone="error">{r.error ?? "The payment was cancelled or failed. No money was taken. You can try again."}</Notice>}
      <div className="flex gap-3">
        {pending && <LinkButton variant="ghost" href={`/billing/return?reference=${encodeURIComponent(reference)}`}>Check again</LinkButton>}
        <LinkButton href={next}>{inSetup ? "Continue setup" : "Back to billing"}</LinkButton>
      </div>
      <p className="text-xs text-ink-soft">Payment reference: {reference}</p>
    </div>
  );
}
