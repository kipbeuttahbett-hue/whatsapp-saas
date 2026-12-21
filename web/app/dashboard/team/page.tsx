import type { Metadata } from "next";
import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant";
import { Card } from "@/components/ui";
import { Loading } from "@/components/Loading";
import { StaffEditor } from "@/components/editors";

export const metadata: Metadata = { title: "Team" };

export default function TeamPage() {
  return <Suspense fallback={<Loading />}><Team /></Suspense>;
}

async function Team() {
  const ctx = await getTenantContext();
  const supabase = await createClient();
  const [{ data: staff }, { data: open }] = await Promise.all([
    supabase.from("staff").select("*").eq("tenant_id", ctx.tenant.id).order("created_at"),
    supabase.from("handovers").select("staff_id").eq("tenant_id", ctx.tenant.id).in("state", ["assigned", "accepted"]),
  ]);
  const load = new Map<string, number>();
  for (const h of open ?? []) if (h.staff_id) load.set(h.staff_id, (load.get(h.staff_id) ?? 0) + 1);
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <h1 className="text-xl font-semibold">Team</h1>
      <Card>
        <p className="mb-4 text-sm text-ink-soft">
          When a customer asks for a person, the chat goes to the next person on duty, in turn. They get a WhatsApp message with a
          summary and a link to reply, and answer ACCEPT or DONE with the chat code. Set people off duty when they're away.
        </p>
        <StaffEditor staff={staff ?? []} />
        {load.size > 0 && (
          <p className="mt-4 text-xs text-ink-soft">
            Open chats: {(staff ?? []).filter((s) => load.has(s.id)).map((s) => `${s.name} ${load.get(s.id)}`).join(", ")}
          </p>
        )}
      </Card>
    </div>
  );
}
