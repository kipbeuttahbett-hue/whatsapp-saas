import { createClient } from "@/lib/supabase/server";
import { kes } from "@/lib/tenant";
import { Card } from "@/components/ui";
import { MarkPaid } from "./MarkPaid";

export const metadata = { title: "Invoices" };
const date = (iso?: string | null) => iso ? new Date(iso).toLocaleDateString("en-KE", { timeZone: "Africa/Nairobi", day: "numeric", month: "short" }) : "";

export default async function AdminInvoices() {
  const supabase = await createClient();
  const [{ data: open }, { data: recent }] = await Promise.all([
    supabase.from("invoices").select("id, number, amount_kes, due_at, description, tenants(name)").eq("state", "open").order("due_at"),
    supabase.from("payments").select("id, amount_kes, method, gateway, gateway_ref, created_at, state, tenants(name)").order("created_at", { ascending: false }).limit(30),
  ]);
  return (
    <div className="space-y-5">
      <Card>
        <h1 className="mb-1 font-semibold">Unpaid invoices</h1>
        <p className="mb-4 text-sm text-ink-soft">For payments that didn't go through Paystack (M-Pesa to your till, bank). Enter the M-Pesa code or bank reference.</p>
        {(open ?? []).length === 0 ? <p className="text-sm text-ink-soft">Nothing unpaid.</p> : (
          <ul className="divide-y divide-line">
            {(open ?? []).map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="text-sm font-semibold">{(i.tenants as unknown as { name: string }).name} · {kes(i.amount_kes)}</p>
                  <p className="text-xs text-ink-soft">{i.number} · {i.description} · due {date(i.due_at)}</p>
                </div>
                <MarkPaid invoiceId={i.id} />
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card>
        <h2 className="mb-3 font-semibold">Recent payments</h2>
        <ul className="divide-y divide-line text-sm">
          {(recent ?? []).map((p) => (
            <li key={p.id} className="flex flex-wrap justify-between gap-2 py-2">
              <span>{(p.tenants as unknown as { name: string }).name} · {kes(p.amount_kes)} · {p.method} via {p.gateway}</span>
              <span className="text-ink-soft">{p.gateway_ref} · {date(p.created_at)}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
