// Billing messages to business owners, sent on WhatsApp from the platform's own number (PLATFORM_NUMBER_ID).
// One message per billing event per business; never bulk.

const REAWAP = "https://reawap.com/api/v1";

export const kes = (n: number) => `KES ${Number(n).toLocaleString("en-KE")}`;
const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-KE", { timeZone: "Africa/Nairobi", day: "numeric", month: "long", year: "numeric" });

export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let d = raw.replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 10 && d.startsWith("0")) d = "254" + d.slice(1);
  if (d.length === 9 && /^[17]/.test(d)) d = "254" + d;
  return d.length >= 8 && d.length <= 15 ? "+" + d : null;
}

export const MESSAGES = {
  paid: (amount: number, number: string, until: string) =>
    `JUZA: we've received ${kes(amount)} for invoice ${number}. Your plan is paid until ${day(until)}. Thank you!`,
  underpaid: (paid: number, due: number, site: string) =>
    `JUZA: we received ${kes(paid)}, but the invoice is ${kes(due)}. Please pay the full amount at ${site}/dashboard/billing, or reply here and we'll sort it out.`,
  renewal: (plan: string, amount: number, due: string, card: string | null, link: string) =>
    card
      ? `JUZA: your ${plan} plan renews on ${day(due)}. We'll charge ${kes(amount)} to your ${card}. Nothing to do. Details: ${link}`
      : `JUZA: your ${plan} plan renews on ${day(due)}. Amount: ${kes(amount)}. Pay by M-Pesa or card here: ${link}`,
  grace: (amount: number, until: string, link: string) =>
    `JUZA: your subscription has ended. Your bot keeps answering customers until ${day(until)}. Pay ${kes(amount)} to keep it running: ${link}`,
  paused: (link: string) =>
    `JUZA: your bot is paused because the subscription wasn't paid. Customers aren't getting replies. Pay to switch it back on: ${link}`,
  cardFailed: (amount: number, link: string) =>
    `JUZA: we couldn't charge ${kes(amount)} to your saved card. Please pay by M-Pesa or another card: ${link}`,
};

export async function sendWhatsApp(apiKey: string, numberId: string, to: string, text: string, key: string) {
  if (!apiKey || !numberId) return { ok: false, status: 0, error: "platform WhatsApp number not set" };
  const res = await fetch(`${REAWAP}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": key.slice(0, 200) },
    body: JSON.stringify({ numberId, to: to.replace(/^\+/, ""), text }),
  });
  let body: Record<string, any> = {};
  try { body = await res.json(); } catch { /* empty */ }
  return { ok: res.ok, status: res.status, error: res.ok ? undefined : String(body.error?.message ?? body.message ?? res.statusText) };
}
