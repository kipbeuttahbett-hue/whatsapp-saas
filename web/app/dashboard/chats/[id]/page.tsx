import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant";
import { displayPhone } from "@/lib/phone";
import { Card } from "@/components/ui";
import { Loading } from "@/components/Loading";
import { HandBack } from "./HandBack";

export const metadata: Metadata = { title: "Chat" };
type Props = { params: Promise<{ id: string }> };
const time = (iso: string) => new Date(iso).toLocaleString("en-KE", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const HSTATE: Record<string, string> = { assigned: "Waiting for staff to accept", accepted: "Accepted", reassigned: "Passed on", escalated: "Escalated", done: "Done" };

export default function ChatPage(props: Props) {
  return <Suspense fallback={<Loading />}><Chat {...props} /></Suspense>;
}

async function Chat({ params }: Props) {
  const { id } = await params;
  const ctx = await getTenantContext();
  const supabase = await createClient();
  const { data: conv } = await supabase.from("conversations").select("id, state, paused_until, contacts(name, phone_e164, language, opted_out_at)")
    .eq("id", id).eq("tenant_id", ctx.tenant.id).maybeSingle();
  if (!conv) notFound();
  const [{ data: msgs }, { data: handovers }] = await Promise.all([
    supabase.from("messages").select("id, direction, sender, body, msg_type, status, created_at")
      .eq("conversation_id", id).order("created_at", { ascending: false }).limit(200),
    supabase.from("handovers").select("id, ref_code, reason, state, assigned_at, accepted_at, done_at, staff(name, phone_e164)")
      .eq("conversation_id", id).order("assigned_at", { ascending: false }).limit(10),
  ]);
  const contact = conv.contacts as unknown as { name: string | null; phone_e164: string; language: string; opted_out_at: string | null };
  const open = (handovers ?? []).find((h) => ["assigned", "accepted", "reassigned", "escalated"].includes(h.state));
  // Messages sent to staff are stored in this chat too; show them as notes, not as customer messages
  const thread = [...(msgs ?? [])].reverse();

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link href="/dashboard/chats" className="text-sm font-semibold text-brand">← All chats</Link>
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold">{contact.name ?? displayPhone(contact.phone_e164)}</h1>
            <p className="text-sm text-ink-soft">{displayPhone(contact.phone_e164)} · {contact.language === "sw" ? "Swahili" : "English"}{contact.opted_out_at ? " · opted out" : ""}</p>
          </div>
          <a href={`https://wa.me/${contact.phone_e164.replace(/^\+/, "")}`} target="_blank" rel="noreferrer"
            className="rounded-lg border border-line px-3 py-2 text-sm font-semibold hover:border-brand">Reply on WhatsApp</a>
        </div>
        {conv.state === "handed_over" && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-warn/5 p-3">
            <p className="text-sm text-warn">
              With {open ? (open.staff as unknown as { name: string } | null)?.name ?? "your team" : "your team"}
              {open ? `: ${HSTATE[open.state]?.toLowerCase()} (chat ${open.ref_code})` : ""}. The bot is quiet in this chat.
            </p>
            <HandBack conversationId={conv.id} />
          </div>
        )}
      </Card>

      <Card>
        <ol className="space-y-3">
          {thread.map((m) => {
            if (m.sender === "system") {
              return <li key={m.id} className="text-center text-xs text-ink-soft">Team note · {time(m.created_at)}: {(m.body ?? "").split("\n")[0]}</li>;
            }
            const mine = m.direction === "out";
            return (
              <li key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[85%] rounded-xl px-3 py-2 text-sm ${mine ? "bg-brand/10" : "bg-mist"}`}>
                  <p className="whitespace-pre-wrap break-words">{m.body?.trim() || `[${m.msg_type}]`}</p>
                  <p className="mt-1 text-[11px] text-ink-soft">
                    {mine ? (m.sender === "ai" ? "AI · " : "Bot · ") : ""}{time(m.created_at)}{mine && m.status === "failed" ? " · not delivered" : ""}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
        {thread.length >= 200 && <p className="mt-4 text-center text-xs text-ink-soft">Showing the latest 200 messages.</p>}
      </Card>

      {(handovers ?? []).length > 0 && (
        <Card>
          <h2 className="mb-3 font-semibold">Handovers</h2>
          <ul className="space-y-2 text-sm">
            {(handovers ?? []).map((h) => {
              const s = h.staff as unknown as { name: string } | null;
              return <li key={h.id} className="flex justify-between gap-3"><span>Chat {h.ref_code} → {s?.name ?? "removed staff member"}</span><span className="text-ink-soft">{HSTATE[h.state]} · {time(h.assigned_at)}</span></li>;
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}
