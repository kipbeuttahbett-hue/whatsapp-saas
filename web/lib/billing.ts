"use server";
// Payments go through the `billing` Edge Function, which holds the Paystack key.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

export type PayState = { error?: string } | undefined;

async function call(route: "checkout" | "verify", body: Record<string, unknown>): Promise<{ ok: boolean; data: Record<string, any> }> {
  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return { ok: false, data: { error: "Please log in again." } };
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/billing/${route}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
        apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    return { ok: res.ok, data: await res.json().catch(() => ({})) };
  } catch {
    return { ok: false, data: { error: "We couldn't reach the payment service. Check your internet and try again." } };
  }
}

/** Opens Paystack's payment page (M-Pesa or card) for the business's open invoice. */
export async function payNow(_: PayState, form: FormData): Promise<PayState> {
  const tenantId = String(form.get("tenant_id") ?? "");
  const saveCard = form.get("save_card") === "on";
  const r = await call("checkout", { tenant_id: tenantId, save_card: saveCard });
  if (!r.ok || !r.data.url) return { error: r.data.error ?? "We couldn't open the payment page. Try again." };
  redirect(r.data.url);
}

/** Called when Paystack sends the customer back. Returns paid, underpaid, pending, failed or abandoned. */
export async function confirmPayment(reference: string): Promise<{ result?: string; error?: string }> {
  const r = await call("verify", { reference });
  if (r.data.result === "paid" || r.data.result === "duplicate" || r.data.result === "already_paid") revalidatePath("/", "layout");
  return r.ok ? { result: r.data.result } : { error: r.data.error ?? "We couldn't confirm the payment yet." };
}

export async function forgetCard(tenantId: string): Promise<void> {
  const supabase = await createClient();
  await supabase.rpc("remove_card", { t: tenantId });
  revalidatePath("/", "layout");
}
