import { createClient } from "@/lib/supabase/server";
import { kes } from "@/lib/tenant";
import { displayPhone } from "@/lib/phone";
import { Card } from "@/components/ui";
import { SuspendButton } from "./SuspendButton";

const date = (iso?: string | null) => iso ? new Date(iso).toLocaleDateString("en-KE", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", year: "2-digit" }) : "–";
const TONE: Record<string, string> = { active: "text-live", grace: "text-warn", paused: "text-alert", pending_payment: "text-ink-soft", cancelled: "text-ink-soft" };

export default async function AdminHome() {
  const supabase = await createClient();
  const [{ data: tenants }, { data: subs }, { data: channels }, { data: owners }] = await Promise.all([
    supabase.from("tenants").select("id, name, industry, location, is_live, setup_step, suspended_at, suspended_reason, created_at").order("created_at", { ascending: false }),
    supabase.from("subscriptions").select("tenant_id, state, interval, current_period_end, cancelled_at, plans!subscriptions_plan_code_fkey(name, price_month_kes, price_year_kes)"),
    supabase.from("channels").select("tenant_id, state, phone_e164").neq("state", "removed"),
    supabase.from("tenant_members").select("tenant_id, user_id").eq("role", "owner"),
  ]);
  const { data: profiles } = await supabase.from("profiles").select("id, full_name, phone_e164").in("id", (owners ?? []).map((o) => o.user_id));
  const sub = new Map((subs ?? []).map((s) => [s.tenant_id, s]));
  const chan = new Map((channels ?? []).map((c) => [c.tenant_id, c]));
  const prof = new Map((profiles ?? []).map((p) => [p.id, p]));
  const owner = new Map((owners ?? []).map((o) => [o.tenant_id, prof.get(o.user_id)]));

  const paying = (subs ?? []).filter((s) => ["active", "grace"].includes(s.state));
  const mrr = paying.reduce((sum, s) => {
    const p = s.plans as unknown as { price_month_kes: number; price_year_kes: number };
    return sum + (s.interval === "year" ? Math.round(p.price_year_kes / 12) : p.price_month_kes);
  }, 0);
  const stats = [
    { label: "Businesses", value: String(tenants?.length ?? 0) },
    { label: "Paying", value: String(paying.length) },
    { label: "Live bots", value: String((tenants ?? []).filter((t) => t.is_live && chan.get(t.id)?.state === "connected").length) },
    { label: "Monthly revenue", value: kes(mrr) },
  ];

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {stats.map((s) => <Card key={s.label} className="!p-4"><p className="font-display text-2xl font-semibold">{s.value}</p><p className="text-xs text-ink-soft">{s.label}</p></Card>)}
      </div>
      <Card className="!p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="border-b border-line text-xs text-ink-soft">
              <tr>{["Business", "Owner", "Plan", "Status", "Paid until", "WhatsApp", "Bot", ""].map((h) => <th key={h} className="px-3 py-2.5 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-line">
              {(tenants ?? []).map((t) => {
                const s = sub.get(t.id); const c = chan.get(t.id); const o = owner.get(t.id);
                const plan = (s?.plans as unknown as { name: string } | undefined)?.name ?? "–";
                return (
                  <tr key={t.id} className={t.suspended_at ? "bg-alert/5" : ""}>
                    <td className="px-3 py-2.5"><p className="font-semibold">{t.name}</p><p className="text-xs text-ink-soft">{t.industry.replace("_", " ")}{t.location ? ` · ${t.location}` : ""}</p></td>
                    <td className="px-3 py-2.5"><p>{o?.full_name ?? "–"}</p><p className="text-xs text-ink-soft">{o?.phone_e164 ? displayPhone(o.phone_e164) : ""}</p></td>
                    <td className="px-3 py-2.5">{plan}{s?.interval === "year" ? " (yearly)" : ""}</td>
                    <td className={`px-3 py-2.5 font-medium ${TONE[s?.state ?? ""] ?? ""}`}>{(s?.state ?? "–").replace("_", " ")}{s?.cancelled_at ? " · cancelling" : ""}</td>
                    <td className="px-3 py-2.5">{date(s?.current_period_end)}</td>
                    <td className="px-3 py-2.5">{c ? <span className={c.state === "connected" ? "text-live" : "text-alert"}>{c.state}</span> : <span className="text-ink-soft">not linked</span>}</td>
                    <td className="px-3 py-2.5">{t.suspended_at ? <span className="text-alert">paused by admin</span> : t.is_live ? "live" : t.setup_step < 7 ? `setup ${t.setup_step}/6` : "testing"}</td>
                    <td className="px-3 py-2.5 text-right"><SuspendButton tenantId={t.id} suspended={Boolean(t.suspended_at)} name={t.name} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
