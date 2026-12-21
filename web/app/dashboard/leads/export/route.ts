import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant";
import { type LeadRow, leadsCsv } from "@/lib/leads";

/** Leads as a CSV file (Biashara and up). RLS limits rows to the signed-in user's business. */
export async function GET() {
  const ctx = await getTenantContext();
  if ((ctx.plan?.limits?.export ?? "none") === "none") {
    return NextResponse.json({ error: "Exporting leads is part of Biashara and Wekeza." }, { status: 403 });
  }
  const supabase = await createClient();
  const { data: flow } = await supabase.from("flows").select("id").eq("tenant_id", ctx.tenant.id).eq("kind", "lead_capture").limit(1).maybeSingle();
  const [{ data: rows }, { data: questions }] = await Promise.all([
    supabase.from("leads").select("id, created_at, score, temperature, state, answers, conversation_id, contacts(name, phone_e164)")
      .eq("tenant_id", ctx.tenant.id).order("created_at", { ascending: false }).limit(10000),
    flow ? supabase.from("flow_questions").select("field_key, prompt_en").eq("flow_id", flow.id).order("position") : Promise.resolve({ data: [] }),
  ]);
  const name = `${ctx.tenant.slug}-leads-${new Date().toISOString().slice(0, 10)}.csv`;
  return new NextResponse(leadsCsv((rows ?? []) as unknown as LeadRow[], questions ?? []), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
  });
}
