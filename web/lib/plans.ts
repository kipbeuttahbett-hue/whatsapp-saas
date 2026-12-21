import { cacheLife } from "next/cache";
import { createClient } from "@supabase/supabase-js";

export type PublicPlan = {
  code: string; name: string; product: "chatbot" | "accelerator";
  price_month_kes: number; price_year_kes: number; limits: Record<string, number | boolean | string>;
};

/** Plan prices for public pages. No login needed (plans are readable by anyone); cached for an hour. */
export async function publicPlans(): Promise<PublicPlan[]> {
  "use cache";
  cacheLife("hours");
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false } });
  const { data } = await sb.from("plans").select("code, name, product, price_month_kes, price_year_kes, limits").eq("is_active", true).order("sort_order");
  return (data ?? []) as PublicPlan[];
}
