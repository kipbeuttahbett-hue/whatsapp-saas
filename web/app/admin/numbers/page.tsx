import { createClient } from "@/lib/supabase/server";
import { Card } from "@/components/ui";

export const metadata = { title: "Numbers" };
const ago = (iso?: string | null) => {
  if (!iso) return "never";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

export default async function AdminNumbers() {
  const supabase = await createClient();
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const [{ data: channels }, { data: failed }] = await Promise.all([
    supabase.from("channels").select("id, phone_e164, state, last_seen_at, connected_at, provider_channel_id, tenants(name, is_live)").neq("state", "removed").order("state"),
    supabase.from("messages").select("channel_id").eq("direction", "out").eq("status", "failed").gte("created_at", since),
  ]);
  const fails = new Map<string, number>();
  for (const f of failed ?? []) fails.set(f.channel_id, (fails.get(f.channel_id) ?? 0) + 1);
  const rows = (channels ?? []).map((c) => ({ ...c, fails: fails.get(c.id) ?? 0 }))
    .sort((a, b) => Number(a.state === "connected") - Number(b.state === "connected") || b.fails - a.fails);

  return (
    <Card className="!p-0">
      <div className="p-5"><h1 className="font-semibold">WhatsApp numbers</h1>
        <p className="text-sm text-ink-soft">Problems first: unlinked numbers, then numbers with failed sends in the last 24 hours.</p></div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[700px] text-left text-sm">
          <thead className="border-y border-line text-xs text-ink-soft"><tr>{["Business", "Number", "State", "Last activity", "Failed sends (24 h)", "Reawap id"].map((h) => <th key={h} className="px-4 py-2.5 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {rows.map((c) => (
              <tr key={c.id}>
                <td className="px-4 py-2.5">{(c.tenants as unknown as { name: string }).name}</td>
                <td className="px-4 py-2.5">{c.phone_e164 ?? "–"}</td>
                <td className={`px-4 py-2.5 font-medium ${c.state === "connected" ? "text-live" : "text-alert"}`}>{c.state}</td>
                <td className="px-4 py-2.5">{ago(c.last_seen_at)}</td>
                <td className={`px-4 py-2.5 ${c.fails ? "font-semibold text-alert" : ""}`}>{c.fails}</td>
                <td className="px-4 py-2.5 font-mono text-xs text-ink-soft">{c.provider_channel_id}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
