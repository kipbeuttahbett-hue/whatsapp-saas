import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type Limits = Record<string, number | boolean | string>;
export type TenantContext = {
  userId: string;
  email: string;
  tenant: Record<string, any>;
  role: "owner" | "manager" | "viewer";
  subscription: Record<string, any>;
  plan: { code: string; name: string; product: string; price_month_kes: number; price_year_kes: number; limits: Limits };
  channel: Record<string, any> | null;
};

/** The signed-in user and their (first) business. Redirects to login or setup when missing. */
export async function getTenantContext(opts: { allowSetup?: boolean } = {}): Promise<TenantContext> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: membership } = await supabase
    .from("tenant_members").select("role, tenants(*)")
    .eq("user_id", user.id).order("created_at").limit(1).maybeSingle();
  if (!membership) redirect("/setup");
  const tenant = membership.tenants as unknown as Record<string, any>;

  const [{ data: subscription }, { data: channel }] = await Promise.all([
    supabase.from("subscriptions").select("*, plans!subscriptions_plan_code_fkey(*)").eq("tenant_id", tenant.id).single(),
    supabase.from("channels").select("*").eq("tenant_id", tenant.id).neq("state", "removed").order("created_at").limit(1).maybeSingle(),
  ]);
  const plan = (subscription as any)?.plans;

  if (!opts.allowSetup && tenant.setup_step < 7) redirect("/setup");
  return {
    userId: user.id, email: user.email ?? "", tenant, role: membership.role as TenantContext["role"],
    subscription: subscription ?? {}, plan, channel: channel ?? null,
  };
}

export function limit(ctx: TenantContext, key: string): number {
  const v = ctx.plan?.limits?.[key];
  return typeof v === "number" ? v : v === true ? -1 : 0;
}

export function feature(ctx: TenantContext, key: string): boolean {
  const v = ctx.plan?.limits?.[key];
  return v === true || (typeof v === "number" && v !== 0) || (typeof v === "string" && v !== "none");
}

export const kes = (n: number) => `KES ${n.toLocaleString("en-KE")}`;
