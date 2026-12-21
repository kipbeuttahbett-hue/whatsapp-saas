// Conversations where the bot asks questions: lead capture (the client's questions) and bookings
// (pick a day, then a time, from numbered lists). Pure functions; the engine saves the state.

import { normalizePhone } from "./text.ts";

export type Lang = "en" | "sw";
export type Option = { label: string; label_sw?: string; points?: number; min?: number; max?: number };
export type Question = {
  key: string; prompt_en: string; prompt_sw: string | null;
  type: "text" | "number" | "choice" | "phone" | "date"; options: Option[]; required: boolean;
};
export type LeadFlow = { id: string; questions: Question[] };

export type FlowState =
  | { kind: "lead"; flowId: string; step: number; answers: Record<string, string | number>; askedAt: string; then: "handover" | "thanks"; score?: number }
  | { kind: "booking"; flowId: string; step: "service" | "day" | "time"; answers: Record<string, string>; askedAt: string; days?: string[]; times?: string[] };

const SKIP = ["skip", "ruka", "pass", "-"];
export const EXIT_WORDS = ["menu", "0", "cancel", "ghairi", "anza upya", "restart"];

// ------------------------------------------------------------------ lead questions

export function questionText(q: Question, lang: Lang): string {
  const base = lang === "sw" && q.prompt_sw?.trim() ? q.prompt_sw : q.prompt_en;
  if (q.type !== "choice" || q.options.length === 0) return base + (q.required ? "" : lang === "sw" ? "\n(Andika RUKA kuruka)" : "\n(Reply SKIP to skip)");
  const lines = q.options.map((o, i) => `${i + 1}. ${lang === "sw" && o.label_sw ? o.label_sw : o.label}`);
  return `${base}\n\n${lines.join("\n")}`;
}

/** "50k" "1.2m" "Ksh 45,000" "elfu 50" "laki 2" -> number */
export function parseAmount(raw: string): number | null {
  const t = raw.toLowerCase().replace(/ksh|kes|shillings?|bob|\/=|=/g, "").trim();
  const sw = t.match(/(elfu|laki|milioni)\s*([\d.,]+)/);
  if (sw) {
    const n = Number(sw[2].replace(/,/g, ""));
    const mult = sw[1] === "elfu" ? 1_000 : sw[1] === "laki" ? 100_000 : 1_000_000;
    return Number.isFinite(n) ? Math.round(n * mult) : null;
  }
  const m = t.replace(/\s/g, "").match(/^([\d.,]+)(k|m|million|mil)?$/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  const mult = m[2] === "k" ? 1_000 : m[2] ? 1_000_000 : 1;
  return Math.round(n * mult);
}

export type Parsed = { ok: true; value: string | number; points: number } | { ok: false; skip?: boolean; retry: string };

export function parseAnswer(q: Question, raw: string, lang: Lang): Parsed {
  const text = raw.trim();
  if (!q.required && SKIP.includes(text.toLowerCase())) return { ok: false, skip: true, retry: "" };
  const again = (en: string, sw: string) => ({ ok: false as const, retry: lang === "sw" ? sw : en });
  switch (q.type) {
    case "choice": {
      const n = Number(text.replace(/[.)]$/, ""));
      let opt = Number.isInteger(n) && n >= 1 && n <= q.options.length ? q.options[n - 1] : undefined;
      opt ??= q.options.find((o) => [o.label, o.label_sw].some((l) => l && l.toLowerCase() === text.toLowerCase()));
      if (!opt) return again(`Please reply with a number from 1 to ${q.options.length}.`, `Tafadhali jibu kwa nambari kuanzia 1 hadi ${q.options.length}.`);
      return { ok: true, value: opt.label, points: opt.points ?? 0 };
    }
    case "number": {
      const v = parseAmount(text);
      if (v === null) return again("Please reply with a number, for example 50,000 or 50k.", "Tafadhali jibu kwa nambari, kwa mfano 50,000 au elfu 50.");
      const band = q.options.find((o) => (o.min ?? -Infinity) <= v && v <= (o.max ?? Infinity));
      return { ok: true, value: v, points: band?.points ?? 0 };
    }
    case "phone": {
      const p = normalizePhone(text);
      if (!p) return again("Please send a phone number, for example 0712 345 678.", "Tafadhali tuma nambari ya simu, kwa mfano 0712 345 678.");
      return { ok: true, value: p, points: 0 };
    }
    default: {
      if (!text) return again("Please type your answer.", "Tafadhali andika jibu lako.");
      return { ok: true, value: text.slice(0, 300), points: 0 };
    }
  }
}

export function temperature(score: number, hot = 70, warm = 40): "hot" | "warm" | "cold" {
  return score >= hot ? "hot" : score >= warm ? "warm" : "cold";
}

export function leadSummary(flow: LeadFlow, answers: Record<string, string | number>): string {
  return flow.questions
    .filter((q) => answers[q.key] !== undefined && answers[q.key] !== "")
    .map((q) => `• ${q.prompt_en.replace(/[?:]\s*$/, "")}: ${typeof answers[q.key] === "number" ? Number(answers[q.key]).toLocaleString("en-KE") : answers[q.key]}`)
    .join("\n");
}

// ------------------------------------------------------------------ bookings

const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY_SW = ["Jumapili", "Jumatatu", "Jumanne", "Jumatano", "Alhamisi", "Ijumaa", "Jumamosi"];
const MONTH_SW = ["Jan", "Feb", "Mac", "Apr", "Mei", "Jun", "Jul", "Ago", "Sep", "Okt", "Nov", "Des"];

/** Nairobi-local date key (YYYY-MM-DD) for an instant */
export function localDay(d: Date, tz = "Africa/Nairobi"): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** Start instant of a local day+time in Nairobi (UTC+3, no daylight saving) */
export function slotInstant(day: string, time: string): Date {
  return new Date(`${day}T${time}:00+03:00`);
}

export function dayLabel(day: string, lang: Lang): string {
  const d = new Date(`${day}T12:00:00+03:00`);
  if (lang === "sw") return `${DAY_SW[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH_SW[d.getUTCMonth()]}`;
  return d.toLocaleDateString("en-KE", { timeZone: "Africa/Nairobi", weekday: "short", day: "numeric", month: "short" });
}

/**
 * Free slots for the next `days` days. slots = {"mon":["09:00","10:00"]}; taken = ISO start times already booked.
 * Skips times less than `leadMinutes` from now.
 */
export function freeSlots(now: Date, slots: Record<string, string[]>, taken: string[], days = 14, leadMinutes = 60): Record<string, string[]> {
  const takenSet = new Set(taken.map((t) => new Date(t).getTime()));
  const out: Record<string, string[]> = {};
  for (let i = 0; i < days; i++) {
    const day = localDay(new Date(now.getTime() + i * 86_400_000));
    const dow = DAY_KEYS[new Date(`${day}T12:00:00+03:00`).getUTCDay()];
    const free = (slots[dow] ?? []).filter((t) => {
      const at = slotInstant(day, t).getTime();
      return at - now.getTime() >= leadMinutes * 60_000 && !takenSet.has(at);
    }).sort();
    if (free.length) out[day] = free;
  }
  return out;
}

export function numbered(items: string[]): string {
  return items.map((x, i) => `${i + 1}. ${x}`).join("\n");
}

export function pickNumber(text: string, count: number): number | null {
  const n = Number(text.trim().replace(/[.)]$/, ""));
  return Number.isInteger(n) && n >= 1 && n <= count ? n - 1 : null;
}
