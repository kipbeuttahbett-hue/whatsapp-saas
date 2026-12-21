// Messages to a business owner (AI limit reached, weekly report, staff not responding).
// Sent from JUZA's own number when PLATFORM_NUMBER_ID is set, otherwise from the business's bot number,
// never to the bot number itself.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { sendText } from "./reawap.ts";
import { normalizePhone } from "./text.ts";

type Row = Record<string, any>;

export async function ownerPhone(db: SupabaseClient, tenantId: string): Promise<string | null> {
  const { data: m } = await db.from("tenant_members").select("user_id").eq("tenant_id", tenantId).eq("role", "owner")
    .order("created_at").limit(1).maybeSingle();
  if (!m) return null;
  const { data: p } = await db.from("profiles").select("phone_e164").eq("id", m.user_id).maybeSingle();
  return normalizePhone(p?.phone_e164 ?? null);
}

/** Returns true if the message was sent. `key` makes retries safe (Reawap Idempotency-Key). */
export async function tellOwner(db: SupabaseClient, apiKey: string, tenantId: string, text: string, key: string): Promise<boolean> {
  const to = await ownerPhone(db, tenantId);
  if (!to) return false;
  const platform = (Deno.env.get("PLATFORM_NUMBER_ID") ?? "").trim();
  if (platform) return (await sendText(apiKey, platform, to, text, key)).ok;
  const { data: chans } = await db.from("channels").select("provider_channel_id, phone_e164").eq("tenant_id", tenantId)
    .eq("state", "connected").order("created_at");
  const ch = (chans ?? []).find((c: Row) => c.phone_e164 !== to);
  if (!ch) return false; // the owner's own number is the bot number and there is no platform number
  return (await sendText(apiKey, ch.provider_channel_id, to, text, key)).ok;
}
