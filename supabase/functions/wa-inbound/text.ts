// Pure text helpers for the bot engine. No I/O, so they are unit-tested.

/** Kenyan-first phone normalisation to E.164 (+2547XXXXXXXX). Returns null for non-numbers. */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const beforeAt = raw.split("@")[0]; // WhatsApp ids look like 2547...@s.whatsapp.net
  let d = beforeAt.replace(/\D/g, "");
  if (!d) return null;
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 10 && d.startsWith("0")) d = "254" + d.slice(1);
  if (d.length === 9 && /^[17]/.test(d)) d = "254" + d;
  if (d.length < 8 || d.length > 15) return null;
  return "+" + d;
}

const STOP_WORDS = ["stop", "acha", "unsubscribe", "stop all"];
export function isStop(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[.!]+$/, "");
  return STOP_WORDS.includes(t);
}

const GREETINGS = ["hi", "hello", "hey", "habari", "mambo", "niaje", "sasa", "hujambo", "good morning",
  "good afternoon", "good evening", "start", "menu", "hallo", "helo", "jambo"];
export function isGreeting(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[^a-z\s]/g, "").trim();
  return t.length > 0 && GREETINGS.some((g) => t === g || t.startsWith(g + " "));
}

const SW_WORDS = ["habari", "bei", "ngapi", "nataka", "tafadhali", "asante", "sawa", "wapi", "gani",
  "nini", "naomba", "nipigie", "mambo", "niaje", "je", "kwa", "hii", "iko", "una", "nina", "sana",
  "leo", "kesho", "pesa", "lipa", "saa", "mtu"];
/** Returns 'sw' when the message reads as Swahili, else null (keep the current language). */
export function detectSwahili(text: string): "sw" | null {
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  if (words.length === 0) return null;
  const hits = words.filter((w) => SW_WORDS.includes(w)).length;
  return hits >= 1 && hits / words.length >= 0.25 ? "sw" : null;
}

export function wantsHuman(text: string, keywords: string[]): boolean {
  const t = " " + text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ") + " ";
  return keywords.some((k) => k.trim() && t.includes(" " + k.toLowerCase().trim() + " "));
}

/** "2" or " 2. " → 2 ; anything else → null */
export function menuChoice(text: string): number | null {
  const m = text.trim().match(/^([1-9])[.)]?$/);
  return m ? Number(m[1]) : null;
}

export type MenuItem = { position: number; label_en: string; label_sw: string | null };

export function renderMenu(items: MenuItem[], lang: "en" | "sw"): string {
  if (items.length === 0) return "";
  const lines = items
    .sort((a, b) => a.position - b.position)
    .map((i) => `${i.position}. ${lang === "sw" && i.label_sw ? i.label_sw : i.label_en}`);
  const nums = items.map((i) => i.position).sort((a, b) => a - b);
  const hint = lang === "sw"
    ? `Jibu kwa nambari (${nums.join(", ")}).`
    : `Reply with a number (${nums.join(", ")}).`;
  return lines.join("\n") + "\n\n" + hint;
}

/** Pick the language version of a text, falling back to English, then to a default. */
export function pick(lang: "en" | "sw", en: string | null | undefined, sw: string | null | undefined, fallback = ""): string {
  if (lang === "sw" && sw && sw.trim()) return sw;
  if (en && en.trim()) return en;
  return fallback;
}

export const DEFAULTS = {
  welcome_en: "Hello! Thanks for messaging us. How can we help?",
  welcome_sw: "Habari! Asante kwa kutuandikia. Tukusaidie vipi?",
  fallback_en: "Sorry, I didn't catch that. Here is what I can help with:",
  fallback_sw: "Samahani, sijaelewa. Hivi ndivyo naweza kukusaidia:",
  stop_en: "You won't get any more messages from us. Send START any time to talk again.",
  stop_sw: "Hutapokea ujumbe tena kutoka kwetu. Tuma START wakati wowote kuongea tena.",
};

// ---------------------------------------------------------------------------
// Q&A matching: word overlap with the question + keyword hits. Score 0..1.
// ---------------------------------------------------------------------------
const STOPWORDS = new Set([
  // English
  "a", "an", "the", "is", "are", "am", "do", "does", "you", "your", "i", "me", "my", "we", "our", "to", "of",
  "in", "on", "for", "and", "or", "it", "this", "that", "what", "how", "can", "please", "pls", "plz", "hi",
  "hello", "there", "with", "at", "be", "have", "has", "any", "about", "much", "many", "will", "would",
  // Swahili
  "je", "na", "ya", "wa", "za", "kwa", "ni", "hii", "hiyo", "gani", "nini", "tafadhali", "naomba", "habari",
  "mimi", "wewe", "yako", "yangu", "katika", "kuna",
]);

export function tokens(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w))
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));
}

export function scoreFaq(message: string, question: string, keywords: string[]): number {
  const m = new Set(tokens(message));
  const q = [...new Set(tokens(question))];
  const overlap = q.length ? q.filter((w) => m.has(w)).length / q.length : 0;
  const msg = " " + message.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ") + " ";
  const kwHit = keywords.some((k) => k.trim().length > 1 && msg.includes(" " + k.toLowerCase().trim() + " "));
  return Math.min(1, overlap + (kwHit ? 0.5 : 0));
}

export type Faq = { id: string; question: string; keywords: string[]; answer_en: string; answer_sw: string | null };

export function bestFaq(message: string, faqs: Faq[]): { faq: Faq; score: number } | null {
  let best: { faq: Faq; score: number } | null = null;
  for (const f of faqs) {
    const s = scoreFaq(message, f.question, f.keywords ?? []);
    if (s > 0 && (!best || s > best.score)) best = { faq: f, score: s };
  }
  return best;
}

// ---------------------------------------------------------------------------
// Business hours. hours = {"mon":[["08:00","18:00"]], ..., "sun":[]}; {} = always open.
// ---------------------------------------------------------------------------
const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export function localParts(now: Date, tz: string): { day: string; hhmm: string } {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false });
  const parts = Object.fromEntries(f.formatToParts(now).map((p) => [p.type, p.value]));
  const day = String(parts.weekday).slice(0, 3).toLowerCase();
  const hour = parts.hour === "24" ? "00" : parts.hour;
  return { day, hhmm: `${hour}:${parts.minute}` };
}

export function isOpen(now: Date, hours: Record<string, [string, string][]> | null | undefined, tz = "Africa/Nairobi"): boolean {
  if (!hours || Object.keys(hours).length === 0) return true;
  const { day, hhmm } = localParts(now, tz);
  if (!DAY_KEYS.includes(day)) return true;
  return (hours[day] ?? []).some(([from, to]) => hhmm >= from && hhmm < to);
}

// ---------------------------------------------------------------------------
// Staff commands sent to the business number: "ACCEPT 4821", "done 4821"
// ---------------------------------------------------------------------------
export function parseStaffCommand(text: string): { cmd: "accept" | "done"; code: string } | null {
  const m = text.trim().match(/^(accept|ok|done|close|nimepokea|nimemaliza)\s*#?(\d{4})$/i);
  if (!m) return null;
  const w = m[1].toLowerCase();
  return { cmd: ["done", "close", "nimemaliza"].includes(w) ? "done" : "accept", code: m[2] };
}

export function refCode(): string {
  return String(1000 + Math.floor(Math.random() * 9000));
}

/** Message types that never get a bot reply */
export const IGNORED_TYPES = new Set(["reaction", "protocol", "revoked", "e2e_notification", "call_log",
  "ciphertext", "poll_update", "edited", "notification", "gp2", "unknown"]);
export const MEDIA_TYPES = new Set(["image", "video", "audio", "voice", "ptt", "document", "location", "contact", "vcard"]);

export const MORE_DEFAULTS = {
  handover_en: (staff: string) => `Thanks! I've passed your message to ${staff} from our team. They will get back to you shortly.`,
  handover_sw: (staff: string) => `Asante! Nimempa ${staff} wa timu yetu ujumbe wako. Atakujibu hivi karibuni.`,
  handover_closed_en: (staff: string) => `Thanks! We're closed right now. ${staff} from our team will get back to you when we open.`,
  handover_closed_sw: (staff: string) => `Asante! Tumefunga kwa sasa. ${staff} wa timu yetu atakujibu tukifungua.`,
  no_staff_en: "Thanks! A member of our team will get back to you soon.",
  no_staff_sw: "Asante! Mtu wa timu yetu atakujibu hivi karibuni.",
};
