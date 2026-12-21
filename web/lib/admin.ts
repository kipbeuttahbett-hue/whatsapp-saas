"use server";
// Platform admin actions. The database functions check is_platform_admin themselves.
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { FormState } from "@/lib/actions";

export async function isAdmin(): Promise<boolean> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return false;
  const { data } = await supabase.from("profiles").select("is_platform_admin").eq("id", user.id).maybeSingle();
  return data?.is_platform_admin === true;
}

export async function adminSuspend(tenantId: string, suspend: boolean, reason?: string): Promise<FormState> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_suspend", { t: tenantId, suspend, reason: reason ?? null });
  if (error) return { error: error.message };
  revalidatePath("/admin", "layout");
  return { ok: suspend ? "Business paused." : "Business switched back on." };
}

export async function adminMarkPaid(_: FormState, f: FormData): Promise<FormState> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_mark_paid", {
    p_invoice: String(f.get("invoice_id") ?? ""), p_ref: String(f.get("ref") ?? ""), p_method: String(f.get("method") ?? "mpesa"),
  });
  if (error) return { error: error.message };
  revalidatePath("/admin", "layout");
  return data === "paid" ? { ok: "Marked paid. The business is active." } : { error: `Not applied: ${data}` };
}
