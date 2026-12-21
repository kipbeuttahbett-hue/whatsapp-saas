// WhatsApp linking for the dashboard: create the client's Reawap number, show the QR, report status.
// Called by the web app's server actions with the user's access token.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { REAWAP_BASE } from "./reawap.ts";

type Row = Record<string, any>;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function reawap(apiKey: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: Row }> {
  const res = await fetch(`${REAWAP_BASE}${path}`, {
    method,
    headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data: Row = {};
  try { data = await res.json(); } catch { /* no body */ }
  // Accept {..}, {data:{..}} or {number:{..}} so a wrapper change on Reawap's side doesn't break linking
  const inner = (data?.data ?? data?.number) as Row | undefined;
  return { status: res.status, body: res.ok && inner && typeof inner === "object" ? { ...data, ...inner } : data };
}

const STATE: Record<string, string> = {
  stopped: "connecting", qr: "connecting", connecting: "connecting", connected: "connected",
  disconnected: "disconnected", logged_out: "disconnected", banned: "disconnected",
};

function friendlyError(r: { status: number; body: Row }): string {
  const code = String(r.body?.error?.code ?? r.body?.code ?? "");
  if (code === "account_key_required") return "WhatsApp linking isn't set up on our side yet. Please contact support.";
  if (code === "plan_limit" || r.status === 402 || r.status === 403) return "We can't add more WhatsApp numbers right now. Please contact support.";
  return "WhatsApp linking failed. Please try again in a minute.";
}

/** Who is calling, and do they own this business? */
async function authorise(sb: SupabaseClient, req: Request, tenantId: string): Promise<Row | Response> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: { user } } = await sb.auth.getUser(token);
  if (!user) return json({ error: "Please log in again." }, 401);
  const { data: m } = await sb.from("tenant_members").select("role").eq("tenant_id", tenantId).eq("user_id", user.id).maybeSingle();
  if (!m || m.role !== "owner") return json({ error: "Only the business owner can link WhatsApp." }, 403);
  return user;
}

export async function handleConnect(sb: SupabaseClient, req: Request, apiKey: string, action: "start" | "status" | "unlink"): Promise<Response> {
  let tenantId = "", channelId = "", addNew = false;
  try {
    const b = await req.json();
    tenantId = String(b.tenant_id ?? ""); channelId = String(b.channel_id ?? ""); addNew = b.add_new === true;
  } catch { /* empty */ }
  if (!tenantId) return json({ error: "Missing business." }, 400);
  const who = await authorise(sb, req, tenantId);
  if (who instanceof Response) return who;

  const [{ data: tenant }, { data: sub }, { data: channels }] = await Promise.all([
    sb.from("tenants").select("id, name").eq("id", tenantId).single(),
    sb.from("subscriptions").select("state, plan_code, plans!subscriptions_plan_code_fkey(limits)").eq("tenant_id", tenantId).single(),
    sb.from("channels").select("*").eq("tenant_id", tenantId).neq("state", "removed").order("created_at"),
  ]);
  // A specific number (Wekeza can have up to 3), a new one, or the first
  let channel: Row | undefined = addNew ? undefined
    : channelId ? (channels ?? []).find((c: Row) => c.id === channelId) : (channels ?? [])[0];
  if (channelId && !channel && !addNew) return json({ error: "That number isn't part of your business." }, 404);

  if (action === "unlink") {
    if (!channel?.provider_channel_id) return json({ status: "none" });
    await reawap(apiKey, "POST", `/numbers/${channel.provider_channel_id}/logout`);
    await sb.from("channels").update({ state: "disconnected" }).eq("id", channel.id);
    return json({ status: "disconnected" });
  }

  if (action === "start") {
    if (!["active", "grace"].includes(sub?.state ?? "")) return json({ error: "Pay your first invoice to link WhatsApp." }, 402);
    if (!channel) {
      const max = Number((sub as Row)?.plans?.limits?.channels ?? 1);
      if (max >= 0 && (channels ?? []).length >= max) {
        return json({ error: max === 1 ? "Your plan includes one WhatsApp number. Upgrade to Wekeza for up to 3." : `Your plan allows ${max} WhatsApp numbers.` }, 403);
      }
      const created = await reawap(apiKey, "POST", "/numbers", { name: `${tenant!.name} (${tenantId.slice(0, 8)})` });
      if (created.status >= 300 || !created.body.id) {
        console.error("reawap create number", created.status, JSON.stringify(created.body));
        return json({ error: friendlyError(created) }, 502);
      }
      const { data: ins, error } = await sb.from("channels").insert({
        tenant_id: tenantId, provider: "reawap", provider_channel_id: String(created.body.id),
        display_name: tenant!.name, state: "connecting",
      }).select("*").single();
      if (error) return json({ error: "Could not save the number." }, 500);
      channel = ins;
    }
    const started = await reawap(apiKey, "POST", `/numbers/${channel!.provider_channel_id}/connect`);
    if (started.status >= 300) {
      console.error("reawap connect", started.status, JSON.stringify(started.body));
      return json({ error: friendlyError(started) }, 502);
    }
    return json({ status: started.body.status ?? "qr", qr: started.body.qr?.image ?? null, channel_id: channel!.id });
  }

  // status
  if (!channel) return json({ status: "none" });
  const info = await reawap(apiKey, "GET", `/numbers/${channel.provider_channel_id}`);
  const status = String(info.body.status ?? "unknown");
  const patch: Row = { state: STATE[status] ?? channel.state, last_seen_at: new Date().toISOString() };
  if (status === "connected") {
    const phone = info.body.phone ? `+${String(info.body.phone).replace(/\D/g, "")}` : channel.phone_e164;
    Object.assign(patch, { phone_e164: phone, connected_at: channel.connected_at ?? new Date().toISOString() });
  }
  await sb.from("channels").update(patch).eq("id", channel.id);
  let qr: string | null = null;
  if (status === "qr" || status === "connecting" || status === "stopped") {
    const q = await reawap(apiKey, "GET", `/numbers/${channel.provider_channel_id}/qr`);
    qr = q.body.qr?.image ?? null;
  }
  return json({ status, qr, phone: patch.phone_e164 ?? channel.phone_e164 ?? null, channel_id: channel.id });
}
