// The bot's decision for one inbound message. Pure: takes a context, returns actions.
// Order follows the system design ("Message flow"); phase 0 covers account, test mode,
// opt-out, consent, menu, Q&A, welcome and fallback. Handover and flows arrive in phase 1+.

import {
  bestFaq, DEFAULTS, detectSwahili, type Faq, isGreeting, isStop, menuChoice, pick, renderMenu,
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
  subscriptionState: string;
  isLive: boolean;
  testNumbers: string[];
  contactPhone: string;
  contactLang: "en" | "sw";
  optedOut: boolean;
  consentGiven: boolean;
  isStaff: boolean;
  pausedUntil: Date | null;
  isFirstMessage: boolean;
  settings: {
    welcome_en: string; welcome_sw: string;
    consent_en: string; consent_sw: string;
    fallback_en: string; fallback_sw: string;
    match_threshold: number;
  };
  menu: MenuEntry[];
  faqs: Faq[];
};

export type Action =
  | { kind: "reply"; text: string }
  | { kind: "opt_out" }
  | { kind: "opt_in" }
  | { kind: "consent_given" }
  | { kind: "set_language"; lang: "en" | "sw" };

export type Decision = { reason: string; actions: Action[]; faqId?: string };

export function decide(c: Context): Decision {
  if (!["active", "grace"].includes(c.subscriptionState)) return { reason: "account_inactive", actions: [] };
  if (c.testNumbers.length > 0 && !c.testNumbers.includes(c.contactPhone)) return { reason: "test_mode", actions: [] };
  if (c.testNumbers.length === 0 && !c.isLive) return { reason: "not_live", actions: [] };
  if (c.isStaff) return { reason: "staff", actions: [] };

  const text = c.text.trim();
  const actions: Action[] = [];

  let lang = c.contactLang;
  const detected = detectSwahili(text);
  if (detected && detected !== lang) {
    lang = detected;
    actions.push({ kind: "set_language", lang });
  }
  const menuText = renderMenu(c.menu, lang);
  const withMenu = (msg: string) => (menuText ? `${msg}\n\n${menuText}` : msg);
  const welcome = pick(lang, c.settings.welcome_en, c.settings.welcome_sw, lang === "sw" ? DEFAULTS.welcome_sw : DEFAULTS.welcome_en);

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
  if (c.pausedUntil && c.pausedUntil > c.now) return { reason: "handed_over", actions: [] };

  if (!c.consentGiven) {
    const consent = pick(lang, c.settings.consent_en, c.settings.consent_sw);
    if (consent) actions.push({ kind: "reply", text: consent });
    actions.push({ kind: "consent_given" });
  }

  // Menu number
  const choice = menuChoice(text);
  if (choice !== null) {
    const item = c.menu.find((m) => m.position === choice);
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

  // Greeting or first contact → welcome + menu; otherwise fallback + menu
  if (isGreeting(text) || c.isFirstMessage) {
    return { reason: "welcome", actions: [...actions, { kind: "reply", text: withMenu(welcome) }] };
  }
  const fallback = pick(lang, c.settings.fallback_en, c.settings.fallback_sw, lang === "sw" ? DEFAULTS.fallback_sw : DEFAULTS.fallback_en);
  return { reason: "fallback", actions: [...actions, { kind: "reply", text: withMenu(fallback) }] };
}
