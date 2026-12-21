// Paystack: webhook signatures, transaction parsing, API calls. Pure helpers are unit-tested.
// Docs: https://paystack.com/docs (Kenya: KES, amounts in cents, M-Pesa via channel "mobile_money")

export const PAYSTACK_BASE = "https://api.paystack.co";
const enc = new TextEncoder();

async function hmac512(key: string, msg: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(msg)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/**
 * Accepts either scheme:
 *  - Paystack-Signature: t=<sec>,v1=<whk_id>:<hex>[,v1=...]  HMAC-SHA512 of "{t}.{body}" with the whsec_ signing secret, 300 s window
 *  - X-Paystack-Signature: <hex>                              HMAC-SHA512 of the body with the secret key (older scheme)
 */
export async function verifyWebhook(
  rawBody: string,
  headers: { modern: string | null; legacy: string | null },
  secrets: { signing?: string; secretKey?: string },
  nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (headers.modern && secrets.signing) {
    let t = NaN;
    const sigs: string[] = [];
    for (const part of headers.modern.split(",")) {
      const [k, ...rest] = part.trim().split("=");
      const v = rest.join("=");
      if (k === "t") t = Number(v);
      if (k === "v1") sigs.push((v.includes(":") ? v.split(":").pop()! : v).toLowerCase());
    }
    if (Number.isFinite(t) && Math.abs(nowSec - t) <= 300 && sigs.length) {
      const expected = await hmac512(secrets.signing, `${t}.${rawBody}`);
      if (sigs.some((s) => safeEqual(expected, s))) return true;
    }
  }
  if (headers.legacy && secrets.secretKey) {
    const expected = await hmac512(secrets.secretKey, rawBody);
    return safeEqual(expected, headers.legacy.trim().toLowerCase());
  }
  return false;
}

export type Settlement = {
  ok: boolean;
  reason?: string;
  reference: string;
  invoiceId: string | null;
  tenantId: string | null;
  amountKes: number;
  method: "mpesa" | "card" | "bank" | "other";
  phone: string | null;
  card: { code: string; label: string } | null;
  saveCard: boolean;
};

/** Turn a Paystack transaction (verify response or webhook data) into what we record. */
export function toSettlement(tx: Record<string, any>): Settlement {
  const meta = typeof tx.metadata === "string" ? safeJson(tx.metadata) : (tx.metadata ?? {});
  const auth = tx.authorization ?? {};
  const channel = String(tx.channel ?? auth.channel ?? "");
  const method = channel === "card" ? "card" : channel === "mobile_money" ? "mpesa" : channel.includes("bank") ? "bank" : "other";
  const base: Settlement = {
    ok: false, reference: String(tx.reference ?? ""), invoiceId: meta.invoice_id ?? null, tenantId: meta.tenant_id ?? null,
    amountKes: Math.floor(Number(tx.amount ?? 0) / 100), method, phone: auth.mobile_money_number ?? tx.customer?.phone ?? null,
    card: method === "card" && auth.reusable && auth.authorization_code
      ? { code: String(auth.authorization_code), label: `${cap(auth.brand ?? auth.card_type ?? "Card")} ending ${auth.last4 ?? "****"}` }
      : null,
    saveCard: meta.save_card === true || meta.save_card === "true",
  };
  if (tx.status !== "success") return { ...base, reason: `status ${tx.status}` };
  if (String(tx.currency ?? "").toUpperCase() !== "KES") return { ...base, reason: `currency ${tx.currency}` };
  if (!base.reference) return { ...base, reason: "no reference" };
  if (!base.invoiceId) return { ...base, reason: "no invoice in metadata" };
  return { ...base, ok: true };
}

/** A reference Paystack has never seen: invoice number plus a random tail, so a retried checkout gets a new one. */
export function newReference(invoiceNumber: string): string {
  const tail = crypto.getRandomValues(new Uint8Array(4));
  return `${invoiceNumber}-${[...tail].map((b) => b.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

function cap(s: string) { return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase(); }
function safeJson(s: string) { try { return JSON.parse(s); } catch { return {}; } }

export async function paystack(secretKey: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, any> }> {
  const res = await fetch(`${PAYSTACK_BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data: Record<string, any> = {};
  try { data = await res.json(); } catch { /* empty */ }
  return { status: res.status, body: data };
}
