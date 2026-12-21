// The bot's decision for one inbound message. Pure: takes a context, returns actions.
// Order follows the system design ("Message flow"). The first rule that matches wins.

import {
  bestFaq, DEFAULTS, detectSwahili, type Faq, IGNORED_TYPES, isGreeting, isStop, MEDIA_TYPES, menuChoice,
  MORE_DEFAULTS, parseStaffCommand, pick, renderMenu, wantsHuman,
} from "./text.ts";
import {
  dayLabel, EXIT_WORDS, type FlowState, type LeadFlow, leadSummary, numbered, parseAnswer, pickNumber, questionText, temperature,
} from "./flows.ts";

export type MenuEntry = {
  position: number;
  label_en: string;
  label_sw: string | null;
  action: "answer" | "faq" | "flow" | "handover";
  answer_en: string | null;
  answer_sw: string | null;
  flowId?: string | null;
  flowKind?: "lead" | "booking" | null;
};

export type Context = {
  now: Date;
  text: string;
  messageType: string;
  subscriptionState: string;
  suspended?: boolean;
  isLive: boolean;
  testNumbers: string[];
  contactPhone: string;
  contactLang: "en" | "sw";
  optedOut: boolean;
  consentGiven: boolean;
  isStaff: boolean;
  hasStaff: boolean;
  isOpenNow: boolean;
  pausedUntil: Date | null;
  isFirstMessage: boolean;
  settings: {
    welcome_en: string; welcome_sw: string;
    consent_en: string; consent_sw: string;
    fallback_en: string; fallback_sw: string;
    away_en: string; away_sw: string;
    handover_keywords: string[];
    match_threshold: number;
  };
  menu: MenuEntry[];
  faqs: Faq[];
  // Phase 2 (all optional so older callers keep working)
  flowState?: FlowState | null;
  leadFlow?: LeadFlow | null;
  leadCapture?: boolean;          // plan allows lead capture
  leadBeforeHandover?: boolean;   // owner setting
  recentLead?: boolean;           // this customer gave details in the last 30 days
  booking?: { enabled: boolean; free: Record<string, string[]> };
  ai?: { enabled: boolean; left: number }; // left: replies left this month, -1 = unlimited
};

export type Action =
  | { kind: "reply"; text: string }
  | { kind: "handover"; reason: string; lang: "en" | "sw"; summary?: string }
  | { kind: "staff_command"; cmd: "accept" | "done"; code: string }
  | { kind: "opt_out" }
  | { kind: "opt_in" }
  | { kind: "consent_given" }
  | { kind: "set_language"; lang: "en" | "sw" }
  | { kind: "set_flow"; state: FlowState | null }
  | { kind: "save_lead"; answers: Record<string, string | number>; score: number; temperature: "hot" | "warm" | "cold"; handedOver: boolean }
  | { kind: "create_booking"; day: string; time: string; service: string; lang: "en" | "sw" }
  | { kind: "ai_reply"; fallback: string; lang: "en" | "sw" };

export type Decision = { reason: string; actions: Action[]; faqId?: string };

const T = {
  leadIntroHandover: { en: "Before I connect you, a few quick questions so our team can help you faster.", sw: "Kabla nikuunganishe, maswali machache ili timu yetu ikusaidie haraka." },
  leadThanks: { en: "Thank you! Our team will get back to you soon.", sw: "Asante! Timu yetu itakujibu hivi karibuni." },
  exitFlow: { en: "No problem. Here is what I can help with:", sw: "Sawa. Naweza kukusaidia na haya:" },
  bookService: { en: "What would you like to book? (for example: haircut, consultation)", sw: "Ungependa kupanga nini? (kwa mfano: kunyoa, ushauri)" },
  bookDay: { en: "Which day suits you? Reply with a number:", sw: "Siku gani inakufaa? Jibu kwa nambari:" },
  bookTime: { en: "Which time? Reply with a number:", sw: "Saa ngapi? Jibu kwa nambari:" },
  bookFull: { en: "Sorry, we have no free times in the next two weeks.", sw: "Samahani, hatuna nafasi wazi katika wiki mbili zijazo." },
  pickNumber: { en: "Please reply with one of the numbers.", sw: "Tafadhali jibu kwa moja ya nambari." },
};
const tr = (k: keyof typeof T, lang: "en" | "sw") => T[k][lang];

export function decide(c: Context): Decision {
  // Gates: account, test mode, live switch
  if (c.suspended) return { reason: "suspended", actions: [] };
  if (!["active", "grace"].includes(c.subscriptionState)) return { reason: "account_inactive", actions: [] };
  if (c.testNumbers.length > 0 && !c.testNumbers.includes(c.contactPhone)) return { reason: "test_mode", actions: [] };
  if (c.testNumbers.length === 0 && !c.isLive) return { reason: "not_live", actions: [] };
  if (IGNORED_TYPES.has(c.messageType)) return { reason: "ignored_type", actions: [] };

  const text = c.text.trim();
  const nowIso = c.now.toISOString();

  // Staff talking to the business number: only commands, never bot replies
  if (c.isStaff) {
    const sc = parseStaffCommand(text);
    return sc ? { reason: "staff_command", actions: [{ kind: "staff_command", ...sc }] } : { reason: "staff", actions: [] };
  }

  const actions: Action[] = [];
  let lang = c.contactLang;
  const detected = detectSwahili(text);
  if (detected && detected !== lang) {
    lang = detected;
    actions.push({ kind: "set_language", lang });
  }
  const menuText = renderMenu(c.menu, lang);
  const withMenu = (msg: string) => (menuText ? `${msg}\n\n${menuText}` : msg);
  const away = c.isOpenNow ? "" : pick(lang, c.settings.away_en, c.settings.away_sw);
  const withAway = (msg: string) => (away ? `${away}\n\n${msg}` : msg);
  const welcome = pick(lang, c.settings.welcome_en, c.settings.welcome_sw, lang === "sw" ? DEFAULTS.welcome_sw : DEFAULTS.welcome_en);
  const reply = (t: string): Action => ({ kind: "reply", text: t });

  const plainHandover = (reason: string, summary?: string): Decision => c.hasStaff
    ? { reason: `handover_${reason}`, actions: [...actions, { kind: "handover", reason, lang, summary }] }
    : {
      reason: `no_staff_${reason}`,
      actions: [...actions, reply(withAway(lang === "sw" ? MORE_DEFAULTS.no_staff_sw : MORE_DEFAULTS.no_staff_en))],
    };

  const leadReady = Boolean(c.leadCapture && c.leadFlow && c.leadFlow.questions.length > 0);
  const startLead = (intro: string): Decision => {
    const flow = c.leadFlow!;
    const state: FlowState = { kind: "lead", flowId: flow.id, step: 0, answers: {}, askedAt: nowIso, then: "handover" };
    return { reason: "lead_start", actions: [...actions, { kind: "set_flow", state }, reply(`${intro}\n\n${questionText(flow.questions[0], lang)}`)] };
  };
  // Asking for a person: collect the lead first when the plan and the owner allow it
  const handover = (reason: string): Decision =>
    leadReady && c.leadBeforeHandover !== false && !c.recentLead && reason !== "media"
      ? startLead(tr("leadIntroHandover", lang))
      : plainHandover(reason);

  // Opt-out
  if (c.optedOut) {
    if (/^start$/i.test(text)) {
      return { reason: "opt_in", actions: [...actions, { kind: "opt_in" }, reply(withMenu(welcome))] };
    }
    return { reason: "opted_out", actions: [] };
  }
  if (isStop(text)) {
    return {
      reason: "opt_out",
      actions: [...actions, { kind: "opt_out" }, { kind: "set_flow", state: null }, reply(lang === "sw" ? DEFAULTS.stop_sw : DEFAULTS.stop_en)],
    };
  }

  // A person already owns this chat
  if (c.pausedUntil && c.pausedUntil > c.now) return { reason: "handed_over", actions: [] };

  // First contact: consent notice once
  if (!c.consentGiven) {
    const consent = pick(lang, c.settings.consent_en, c.settings.consent_sw);
    if (consent) actions.push(reply(consent));
    actions.push({ kind: "consent_given" });
  }

  // ---------------------------------------------------------------- in the middle of questions
  const fs = c.flowState ?? null;
  if (fs) {
    const lower = text.toLowerCase();
    if (EXIT_WORDS.includes(lower)) {
      return { reason: "flow_exit", actions: [...actions, { kind: "set_flow", state: null }, reply(withMenu(tr("exitFlow", lang)))] };
    }
    const wantsPerson = wantsHuman(text, c.settings.handover_keywords) || (!text && MEDIA_TYPES.has(c.messageType));
    if (fs.kind === "lead") {
      const flow = c.leadFlow && c.leadFlow.id === fs.flowId ? c.leadFlow : null;
      const partial = flow ? leadSummary(flow, fs.answers) : "";
      if (wantsPerson || !flow) {
        const saved: Action[] = Object.keys(fs.answers).length
          ? [{ kind: "save_lead", answers: fs.answers, score: 0, temperature: "cold", handedOver: c.hasStaff }] : [];
        actions.push({ kind: "set_flow", state: null }, ...saved);
        return plainHandover("keyword", partial || undefined);
      }
      const q = flow.questions[fs.step];
      if (!q) {
        actions.push({ kind: "set_flow", state: null });
        return plainHandover("flow_done", partial);
      }
      const parsed = parseAnswer(q, text, lang);
      if (!parsed.ok && !parsed.skip) {
        return { reason: "flow_retry", actions: [...actions, reply(`${parsed.retry}\n\n${questionText(q, lang)}`)] };
      }
      const answers = { ...fs.answers };
      const score = Math.min(100, ((fs as { score?: number }).score ?? 0) + (parsed.ok ? parsed.points : 0));
      if (parsed.ok) answers[q.key] = parsed.value;
      const next = fs.step + 1;
      if (next < flow.questions.length) {
        const state = { ...fs, step: next, answers, askedAt: nowIso, score } as FlowState;
        return { reason: "flow_next", actions: [...actions, { kind: "set_flow", state }, reply(questionText(flow.questions[next], lang))] };
      }
      const temp = temperature(score);
      actions.push(
        { kind: "set_flow", state: null },
        { kind: "save_lead", answers, score, temperature: temp, handedOver: c.hasStaff },
      );
      if (c.hasStaff) return { reason: "lead_done", actions: [...actions, { kind: "handover", reason: "flow_done", lang, summary: leadSummary(flow, answers) }] };
      return { reason: "lead_done", actions: [...actions, reply(tr("leadThanks", lang))] };
    }

    // booking
    if (wantsPerson || !c.booking?.enabled) {
      actions.push({ kind: "set_flow", state: null });
      return plainHandover("booking");
    }
    if (fs.step === "service") {
      const days = Object.keys(c.booking.free).slice(0, 7);
      if (!days.length) {
        actions.push({ kind: "set_flow", state: null }, reply(tr("bookFull", lang)));
        return plainHandover("booking_full");
      }
      const state: FlowState = { ...fs, step: "day", answers: { service: text.slice(0, 100) }, days, askedAt: nowIso };
      return { reason: "booking_day", actions: [...actions, { kind: "set_flow", state }, reply(`${tr("bookDay", lang)}\n\n${numbered(days.map((d) => dayLabel(d, lang)))}`)] };
    }
    if (fs.step === "day") {
      const days = fs.days ?? [];
      const i = pickNumber(text, days.length);
      if (i === null) return { reason: "flow_retry", actions: [...actions, reply(`${tr("pickNumber", lang)}\n\n${numbered(days.map((d) => dayLabel(d, lang)))}`)] };
      const times = c.booking.free[days[i]] ?? [];
      if (!times.length) {
        const fresh = Object.keys(c.booking.free).slice(0, 7);
        const state: FlowState = { ...fs, step: "day", days: fresh, askedAt: nowIso };
        return { reason: "booking_day", actions: [...actions, { kind: "set_flow", state }, reply(`${tr("bookDay", lang)}\n\n${numbered(fresh.map((d) => dayLabel(d, lang)))}`)] };
      }
      const state: FlowState = { ...fs, step: "time", answers: { ...fs.answers, day: days[i] }, times, askedAt: nowIso };
      return { reason: "booking_time", actions: [...actions, { kind: "set_flow", state }, reply(`${dayLabel(days[i], lang)}. ${tr("bookTime", lang)}\n\n${numbered(times)}`)] };
    }
    const times = fs.times ?? [];
    const i = pickNumber(text, times.length);
    if (i === null) return { reason: "flow_retry", actions: [...actions, reply(`${tr("pickNumber", lang)}\n\n${numbered(times)}`)] };
    return {
      reason: "booking_made",
      actions: [...actions, { kind: "set_flow", state: null },
        { kind: "create_booking", day: fs.answers.day, time: times[i], service: fs.answers.service ?? "", lang }],
    };
  }

  // Photos, documents, voice notes: a person should look at them
  if (!text && MEDIA_TYPES.has(c.messageType)) return handover("media");
  if (!text && c.messageType === "sticker") return { reason: "ignored_sticker", actions: [] };
  if (!text) return { reason: "empty", actions: [] };

  // Customer asks for a person
  if (wantsHuman(text, c.settings.handover_keywords)) return handover("keyword");

  // Menu number
  const choice = menuChoice(text);
  if (choice !== null) {
    const item = c.menu.find((m) => m.position === choice);
    if (item?.action === "handover") return handover("menu");
    if (item?.action === "flow") {
      if (item.flowKind === "booking" && c.booking?.enabled) {
        const state: FlowState = { kind: "booking", flowId: item.flowId ?? "", step: "service", answers: {}, askedAt: nowIso };
        return { reason: "booking_start", actions: [...actions, { kind: "set_flow", state }, reply(tr("bookService", lang))] };
      }
      if (item.flowKind === "lead" && leadReady) return startLead(pick(lang, item.answer_en, item.answer_sw, lang === "sw" ? "Sawa!" : "Sure!"));
      return plainHandover("menu");
    }
    if (item && (item.action === "answer" || item.action === "faq")) {
      const answer = pick(lang, item.answer_en, item.answer_sw);
      if (answer) return { reason: "menu", actions: [...actions, reply(answer)] };
    }
  }

  // Q&A
  const hit = bestFaq(text, c.faqs);
  if (hit && hit.score >= c.settings.match_threshold) {
    return {
      reason: "faq",
      faqId: hit.faq.id,
      actions: [...actions, reply(pick(lang, hit.faq.answer_en, hit.faq.answer_sw))],
    };
  }

  // Greeting or first contact: welcome + menu. Otherwise AI (if on and within the monthly cap) or fallback + menu.
  if (isGreeting(text) || c.isFirstMessage) {
    return { reason: "welcome", actions: [...actions, reply(withAway(withMenu(welcome)))] };
  }
  const fallback = withAway(withMenu(pick(lang, c.settings.fallback_en, c.settings.fallback_sw, lang === "sw" ? DEFAULTS.fallback_sw : DEFAULTS.fallback_en)));
  if (c.ai?.enabled && c.ai.left !== 0) return { reason: "ai", actions: [...actions, { kind: "ai_reply", fallback, lang }] };
  return { reason: "fallback", actions: [...actions, reply(fallback)] };
}
