import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant";
import { displayPhone } from "@/lib/phone";
import { Card } from "@/components/ui";
import { Loading } from "@/components/Loading";

export const metadata: Metadata = { title: "Chats" };
type Props = { searchParams: Promise<{ show?: string }> };

const when = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  const today = new Date().toLocaleDateString("en-KE", { timeZone: "Africa/Nairobi" }) === d.toLocaleDateString("en-KE", { timeZone: "Africa/Nairobi" });
  return d.toLocaleString("en-KE", { timeZone: "Africa/Nairobi", ...(today ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short" }) });
};
const STATE: Record<string, { label: string; cls: string }> = {
  bot: { label: "Bot", cls: "bg-brand/10 text-brand" },
  in_flow: { label: "Bot", cls: "bg-brand/10 text-brand" },
  handed_over: { label: "With your team", cls: "bg-warn/10 text-warn" },
  closed: { label: "Closed", cls: "bg-line text-ink-soft" },
};

export default function ChatsPage(props: Props) {
  return <Suspense fallback={<Loading />}><Chats {...props} /></Suspense>;
}

async function Chats({ searchParams }: Props) {
  const { show } = await searchParams;
  const waiting = show === "team";
  const ctx = await getTenantContext();
  const supabase = await createClient();
  let q = supabase.from("conversations").select("id, state, last_inbound_at, contacts(name, phone_e164, opted_out_at)")
    .eq("tenant_id", ctx.tenant.id).not("last_inbound_at", "is", null).order("last_inbound_at", { ascending: false }).limit(100);
  if (waiting) q = q.eq("state", "handed_over");
  const { data: convs } = await q;
  const ids = (convs ?? []).map((c) => c.id);
  const { data: lastMsgs } = ids.length
    ? await supabase.from("messages").select("conversation_id, body, msg_type, direction, created_at")
      .in("conversation_id", ids).eq("direction", "in").order("created_at", { ascending: false }).limit(400)
    : { data: [] };
  const last = new Map<string, { body: string | null; msg_type: string }>();
  for (const m of lastMsgs ?? []) if (!last.has(m.conversation_id)) last.set(m.conversation_id, m);

  const tab = (href: string, label: string, on: boolean) => (
    <Link href={href} className={`rounded-md px-3 py-1.5 text-sm font-semibold ${on ? "bg-ink text-white" : "text-ink-soft hover:text-ink"}`}>{label}</Link>
  );

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Chats</h1>
        <div className="flex gap-1 rounded-lg border border-line bg-white p-1">
          {tab("/dashboard/chats", "All", !waiting)}
          {tab("/dashboard/chats?show=team", "With your team", waiting)}
        </div>
      </div>
      <Card className="!p-0">
        {(convs ?? []).length === 0 ? (
          <p className="p-6 text-sm text-ink-soft">{waiting ? "No chats are waiting for your team." : "No chats yet. When customers message your WhatsApp number, they appear here."}</p>
        ) : (
          <ul className="divide-y divide-line">
            {(convs ?? []).map((c) => {
              const contact = c.contacts as unknown as { name: string | null; phone_e164: string; opted_out_at: string | null };
              const m = last.get(c.id);
              const st = STATE[c.state] ?? STATE.bot;
              return (
                <li key={c.id}>
                  <Link href={`/dashboard/chats/${c.id}`} className="flex items-start gap-3 px-4 py-3 hover:bg-mist">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{contact.name ?? displayPhone(contact.phone_e164)}
                        {contact.name && <span className="ml-2 font-normal text-ink-soft">{displayPhone(contact.phone_e164)}</span>}</p>
                      <p className="truncate text-sm text-ink-soft">{m ? (m.body?.trim() || `[${m.msg_type}]`) : ""}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-xs text-ink-soft">{when(c.last_inbound_at)}</p>
                      <span className={`mt-1 inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold ${contact.opted_out_at ? "bg-line text-ink-soft" : st.cls}`}>
                        {contact.opted_out_at ? "Opted out" : st.label}
                      </span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
