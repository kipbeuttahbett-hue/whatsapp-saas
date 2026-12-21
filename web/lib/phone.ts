/** Kenyan-first E.164 normaliser (same rules as the bot engine). */
export function normalizePhone(raw: string): string | null {
  let d = raw.split("@")[0].replace(/\D/g, "");
  if (!d) return null;
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 10 && d.startsWith("0")) d = "254" + d.slice(1);
  if (d.length === 9 && /^[17]/.test(d)) d = "254" + d;
  if (d.length < 8 || d.length > 15) return null;
  return "+" + d;
}

export function displayPhone(e164: string): string {
  return e164.startsWith("+254") ? "0" + e164.slice(4).replace(/(\d{3})(\d{3})(\d{3})/, "$1 $2 $3") : e164;
}
