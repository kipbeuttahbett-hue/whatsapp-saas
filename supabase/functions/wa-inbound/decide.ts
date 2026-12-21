// The bot's decision for one inbound message. Pure: takes a context, returns actions.
// Order follows the system design ("Message flow"). The first rule that matches wins.

import {
  bestFaq, DEFAULTS, detectSwahili, type Faq, IGNORED_TYPES, isGreeting, isStop, MEDIA_TYPES, menuChoice,
  MORE_DEFAULTS, parseStaffCommand, pick, renderMenu, wantsHuman,
} from "./text.ts";

export type MenuEntry = {
  position: number;
  label_en: string;
  label_sw: string | null;
  action: "answer" | "faq" | "flow" | "handover";
  answer_en: string | null;
  answer_sw: string | null;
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
};

export type Action =
  | { kind: "reply"; text: string }
  | { kind: "handover"; reason: string; lang: "en" | "sw" }
  | { kind: "staff_command"; cmd: "accept" | "done"; code: string }
  | { kind: "opt_out" }
  | { kind: "opt_in" }
  | { kind: "consent_given" }
  | { kind: "set_language"; lang: "en" | "sw" };

export type Decision = { reason: string; actions: Action[]; faqId?: string };

export function decide(c: Context): Decision {
  // Gates: account, test mode, live switch
  if (c.suspended) return { reason: "suspended", actions: [] };
  if (!["active", "grace"].includes(c.subscriptionState)) return { reason: "account_inactive", actions: [] };
  if (c.testNumbers.length > 0 && !c.testNumbers.includes(c.contactPhone)) return { reason: "test_mode", actions: [] };
  if (c.testNumbers.length === 0 && !c.isLive) return { reason: "not_live", actions: [] };
  if (IGNORED_TYPES.has(c.messageType)) return { reason: "ignored_type", actions: [] };

  const text = c.text.trim();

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
  const handover = (reason: string): Decision => c.hasStaff
    ? { reason: `handover_${reason}`, actions: [...actions, { kind: "handover", reason, lang }] }
    : {
      reason: `no_staff_${reason}`,
      actions: [...actions, { kind: "reply", text: withAway(lang === "sw" ? MORE_DEFAULTS.no_staff_sw : MORE_DEFAULTS.no_staff_en) }],
    };

  // Opt-out
  if (c.optedOut) {
    if (/^start$/i.test(text)) {
      return { reason: "opt_in", actions: [...actions, { kind: "opt_in" }, { kind: "reply", text: withMenu(welcome) }] };
    }
    return { reason: "opted_out", actions: [] };
  }
  if (isStop(text)) {
    return {
      reason: "opt_out",
      actions: [...actions, { kind: "opt_out" }, { kind: "reply", text: lang === "sw" ? DEFAULTS.stop_sw : DEFAULTS.stop_en }],
    };
  }

  // A person already owns this chat
  if (c.pausedUntil && c.pausedUntil > c.now) return { reason: "handed_over", actions: [] };

  // First contact: consent notice once
  if (!c.consentGiven) {
    const consent = pick(lang, c.settings.consent_en, c.settings.consent_sw);
    if (consent) actions.push({ kind: "reply", text: consent });
    actions.push({ kind: "consent_given" });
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
    if (item && (item.action === "answer" || item.action === "faq")) {
      const answer = pick(lang, item.answer_en, item.answer_sw);
      if (answer) return { reason: "menu", actions: [...actions, { kind: "reply", text: answer }] };
    }
  }

  // Q&A
  const hit = bestFaq(text, c.faqs);
  if (hit && hit.score >= c.settings.match_threshold) {
    return {
      reason: "faq",
      faqId: hit.faq.id,
      actions: [...actions, { kind: "reply", text: pick(lang, hit.faq.answer_en, hit.faq.answer_sw) }],
    };
  }

  // Greeting or first contact: welcome + menu. Otherwise fallback + menu. Away note when closed.
  if (isGreeting(text) || c.isFirstMessage) {
    return { reason: "welcome", actions: [...actions, { kind: "reply", text: withAway(withMenu(welcome)) }] };
  }
  const fallback = pick(lang, c.settings.fallback_en, c.settings.fallback_sw, lang === "sw" ? DEFAULTS.fallback_sw : DEFAULTS.fallback_en);
  return { reason: "fallback", actions: [...actions, { kind: "reply", text: withAway(withMenu(fallback)) }] };
}
