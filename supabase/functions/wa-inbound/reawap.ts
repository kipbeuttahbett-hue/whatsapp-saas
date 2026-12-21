// Reawap connector: webhook signature check, inbound parsing, sending.
// Docs: https://reawap.com/docs (base https://reawap.com/api/v1)

export const REAWAP_BASE = "https://reawap.com/api/v1";

const enc = new TextEncoder();

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(await crypto.subtle.sign("HMAC", key, enc.encode(payload)));
}

/**
 * Reawap-Signature: "t=<unix seconds>,v1=<hex>". HMAC-SHA256 over "{t}.{raw body}".
 * Rejects signatures older than 5 minutes.
 */
export async function verifySignature(
  secret: string, header: string | null, rawBody: string, nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(
    header.split(",").map((p) => p.trim().split("=", 2)).filter((kv) => kv.length === 2),
  ) as Record<string, string>;
  const t = Number(parts.t);
  const v1 = (parts.v1 ?? "").toLowerCase();
  if (!Number.isFinite(t) || !v1) return false;
  if (Math.abs(nowSec - t) > 300) return false;
  const expected = await hmacHex(secret, `${parts.t}.${rawBody}`);
  return safeEqual(expected, v1);
}

export type ReawapEvent = {
  id: string;
  type: string;
  createdAt?: string;
  numberId?: string;
  data?: Record<string, unknown>;
};

export type InboundMessage = {
  providerMessageId: string;
  numberId: string;
  from: string;           // raw sender as Reawap gave it
  name: string | null;
  text: string;
  type: string;
  mediaUrl: string | null;
};

/** Returns the customer message, or null for messages we must ignore (our own, groups, empty). */
export function parseInbound(evt: ReawapEvent): InboundMessage | null {
  if (evt.type !== "message.received" || !evt.data) return null;
  const d = evt.data as Record<string, any>;
  const direction = String(d.direction ?? "in").toLowerCase();
  if (direction.startsWith("out") || d.fromMe === true) return null;
  const chatId = String(d.chatId ?? "");
  if (chatId.includes("@g.us") || d.isGroup === true || chatId.includes("@broadcast") || chatId.includes("@newsletter")) {
    return null;
  }
  const type = String(d.type ?? "text").toLowerCase();
  if (["reaction", "protocol", "revoked", "e2e_notification", "call_log", "ciphertext", "poll_update"].includes(type)) {
    return null;
  }
  const from = String(d.contact?.phone ?? d.from ?? "");
  const id = String(d.id ?? "");
  const numberId = String(evt.numberId ?? d.numberId ?? "");
  if (!id || !numberId || !from) return null;
  const media = d.media as Record<string, any> | undefined;
  return {
    providerMessageId: id,
    numberId,
    from,
    name: (d.contact?.name as string) ?? null,
    text: typeof d.text === "string" ? d.text : "",
    type,
    mediaUrl: (media?.url as string) ?? null,
  };
}

export type SendResult = { ok: boolean; providerMessageId?: string; status: number; error?: string; retryAfter?: number };

/** POST /v1/messages with an account key. Returns 202 "queued" on success. */
export async function sendText(
  apiKey: string, numberId: string, toE164: string, text: string, idempotencyKey: string,
): Promise<SendResult> {
  const res = await fetch(`${REAWAP_BASE}/messages`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({ numberId, to: toE164.replace(/^\+/, ""), text: text.slice(0, 4096) }),
  });
  let body: Record<string, any> = {};
  try { body = await res.json(); } catch { /* empty body */ }
  if (res.ok) {
    const id = body.id ?? body.data?.id ?? body.message?.id;
    return { ok: true, providerMessageId: id ? String(id) : undefined, status: res.status };
  }
  return {
    ok: false,
    status: res.status,
    error: String(body.error?.message ?? body.error ?? body.message ?? res.statusText),
    retryAfter: Number(res.headers.get("Retry-After")) || undefined,
  };
}
