import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { kes } from "@/lib/tenant";
import { Loading } from "@/components/Loading";
import { PrintButton } from "./PrintButton";

export const metadata: Metadata = { title: "Receipt" };
const date = (iso?: string | null) => iso ? new Date(iso).toLocaleDateString("en-KE", { timeZone: "Africa/Nairobi", day: "numeric", month: "long", year: "numeric" }) : "";
const METHOD: Record<string, string> = { mpesa: "M-Pesa", card: "Card", bank: "Bank transfer", other: "Other" };
type Props = { params: Promise<{ id: string }> };

export default function ReceiptPage(props: Props) {
  return <Suspense fallback={<Loading />}><Receipt {...props} /></Suspense>;
}

async function Receipt({ params }: Props) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: inv } = await supabase.from("invoices").select("*, tenants(name, location)").eq("id", id).eq("state", "paid").maybeSingle();
  if (!inv) notFound();
  const { data: pay } = await supabase.from("payments").select("method, gateway_ref, created_at, amount_kes")
    .eq("invoice_id", id).eq("state", "succeeded").order("created_at", { ascending: false }).limit(1).maybeSingle();
  const t = inv.tenants as { name: string; location: string | null };

  return (
    <div className="mx-auto max-w-xl">
      <div className="mb-4 flex justify-end print:hidden"><PrintButton /></div>
      <article className="rounded-xl border border-line bg-white p-8 print:border-0 print:p-0">
        <header className="mb-8 flex items-start justify-between">
          <div>
            <p className="font-display text-xl font-semibold">juza<span className="text-accent">.</span></p>
            <p className="text-xs text-ink-soft">Creatives Software, Nairobi</p>
          </div>
          <div className="text-right">
            <p className="font-display text-lg font-semibold">Receipt</p>
            <p className="text-sm text-ink-soft">{inv.number}</p>
          </div>
        </header>
        <dl className="grid grid-cols-2 gap-y-2 text-sm">
          <dt className="text-ink-soft">Billed to</dt><dd className="text-right font-medium">{t.name}{t.location ? `, ${t.location}` : ""}</dd>
          <dt className="text-ink-soft">Paid on</dt><dd className="text-right">{date(inv.paid_at)}</dd>
          {pay && <><dt className="text-ink-soft">Paid by</dt><dd className="text-right">{METHOD[pay.method] ?? pay.method}</dd>
            <dt className="text-ink-soft">Reference</dt><dd className="text-right break-all">{pay.gateway_ref}</dd></>}
        </dl>
        <table className="mt-8 w-full text-sm">
          <thead className="border-b border-line text-left text-xs text-ink-soft"><tr><th className="py-2 font-medium">Description</th><th className="py-2 text-right font-medium">Amount</th></tr></thead>
          <tbody>
            <tr className="border-b border-line">
              <td className="py-3">{inv.description}<br /><span className="text-xs text-ink-soft">{date(inv.period_start)} to {date(inv.period_end)}</span></td>
              <td className="py-3 text-right tabular-nums">{kes(inv.amount_kes)}</td>
            </tr>
          </tbody>
          <tfoot><tr><td className="py-3 font-semibold">Total paid</td><td className="py-3 text-right font-semibold tabular-nums">{kes(pay?.amount_kes ?? inv.amount_kes)}</td></tr></tfoot>
        </table>
        <p className="mt-10 text-xs text-ink-soft">Thank you for your business. Questions about this receipt? Reply to any JUZA message on WhatsApp.</p>
      </article>
    </div>
  );
}
