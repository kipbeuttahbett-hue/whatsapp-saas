"use server";
// Bridges the dashboard to wa-inbound's /connect routes. The function checks the user's token
// itself and holds the Reawap key; the web app never sees it.
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

export type LinkResult = { status: string; qr?: string | null; phone?: string | null; error?: string };

async function call(route: "start" | "status" | "unlink", tenantId: string): Promise<LinkResult> {
  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return { status: "error", error: "Please log in again." };
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/wa-inbound/connect/${route}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
        apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      },
      body: JSON.stringify({ tenant_id: tenantId }),
      cache: "no-store",
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { status: "error", error: body.error ?? "Something went wrong. Try again." };
    return body as LinkResult;
  } catch {
    return { status: "error", error: "We couldn't reach the server. Check your internet and try again." };
  }
}

export async function startLink(tenantId: string) { return call("start", tenantId); }
export async function linkStatus(tenantId: string) {
  const r = await call("status", tenantId);
  if (r.status === "connected") revalidatePath("/", "layout");
  return r;
}
export async function unlink(tenantId: string) {
  const r = await call("unlink", tenantId);
  revalidatePath("/", "layout");
  return r;
}
