import assert from "node:assert/strict";
import { newReference, toSettlement, verifyWebhook } from "./paystack.ts";
import { MESSAGES, normalizePhone } from "./notify.ts";

const enc = new TextEncoder();
async function hmac512(key: string, msg: string) {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(msg)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const body = JSON.stringify({ event: "charge.success", data: { reference: "INV-2026-000001-AB12CD34" } });

Deno.test("legacy X-Paystack-Signature with the secret key", async () => {
  const sig = await hmac512("sk_test_abc", body);
  assert.equal(await verifyWebhook(body, { modern: null, legacy: sig }, { secretKey: "sk_test_abc" }), true);
  assert.equal(await verifyWebhook(body + " ", { modern: null, legacy: sig }, { secretKey: "sk_test_abc" }), false);
  assert.equal(await verifyWebhook(body, { modern: null, legacy: sig }, { secretKey: "sk_test_other" }), false);
});

Deno.test("Paystack-Signature with whsec secret, timestamp window and rotation", async () => {
  const now = 1_800_000_000;
  const sig = await hmac512("whsec_one", `${now}.${body}`);
  const header = `t=${now},v1=whk_old:${"0".repeat(128)},v1=whk_new:${sig}`;
  assert.equal(await verifyWebhook(body, { modern: header, legacy: null }, { signing: "whsec_one" }, now + 10), true);
  assert.equal(await verifyWebhook(body, { modern: header, legacy: null }, { signing: "whsec_one" }, now + 400), false, "too old");
  assert.equal(await verifyWebhook(body, { modern: header, legacy: null }, { signing: "whsec_two" }, now), false, "wrong secret");
});

Deno.test("no secrets configured rejects everything", async () => {
  assert.equal(await verifyWebhook(body, { modern: "t=1,v1=x:y", legacy: "abc" }, {}), false);
});

Deno.test("M-Pesa transaction becomes a settlement in shillings", () => {
  const s = toSettlement({
    status: "success", currency: "KES", reference: "INV-1-AA", amount: 150000, channel: "mobile_money",
    authorization: { mobile_money_number: "254712345678", reusable: false },
    metadata: { invoice_id: "inv-1", tenant_id: "t-1" },
  });
  assert.equal(s.ok, true);
  assert.equal(s.amountKes, 1500);
  assert.equal(s.method, "mpesa");
  assert.equal(s.card, null);
});

Deno.test("reusable card is offered for saving only when asked", () => {
  const tx = {
    status: "success", currency: "KES", reference: "R1", amount: 350000, channel: "card",
    authorization: { reusable: true, authorization_code: "AUTH_x1", brand: "visa", last4: "4081" },
    metadata: JSON.stringify({ invoice_id: "i", tenant_id: "t", save_card: true }),
  };
  const s = toSettlement(tx);
  assert.equal(s.method, "card");
  assert.deepEqual(s.card, { code: "AUTH_x1", label: "Visa ending 4081" });
  assert.equal(s.saveCard, true);
});

Deno.test("failed, foreign-currency and unlinked transactions are not settled", () => {
  assert.equal(toSettlement({ status: "failed", currency: "KES", reference: "r", metadata: { invoice_id: "i" } }).ok, false);
  assert.equal(toSettlement({ status: "success", currency: "NGN", reference: "r", metadata: { invoice_id: "i" } }).ok, false);
  assert.equal(toSettlement({ status: "success", currency: "KES", reference: "r", metadata: {} }).ok, false);
});

Deno.test("references are unique per checkout", () => {
  const a = newReference("INV-2026-000007"), b = newReference("INV-2026-000007");
  assert.match(a, /^INV-2026-000007-[0-9A-F]{8}$/);
  assert.notEqual(a, b);
});

Deno.test("owner phone and message wording", () => {
  assert.equal(normalizePhone("0725 232 692"), "+254725232692");
  assert.equal(normalizePhone(null), null);
  const m = MESSAGES.grace(1500, "2027-01-03T09:00:00Z", "https://x/dashboard/billing");
  assert.match(m, /KES 1,500/);
  assert.match(m, /3 January 2027/);
});
