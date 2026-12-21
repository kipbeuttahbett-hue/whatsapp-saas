import { deepStrictEqual as assertEquals, ok as assert } from "node:assert";
import { bestFaq, detectSwahili, isGreeting, isOpen, isStop, menuChoice, normalizePhone, parseStaffCommand, renderMenu, scoreFaq, wantsHuman } from "./text.ts";
import { hmacHex, parseInbound, verifySignature } from "./reawap.ts";
import { type Context, decide } from "./decide.ts";
import { nextFollowUp } from "./followup.ts";

// ---------- text helpers ----------
Deno.test("normalizePhone handles Kenyan formats and WhatsApp ids", () => {
  assertEquals(normalizePhone("0725232692"), "+254725232692");
  assertEquals(normalizePhone("725232692"), "+254725232692");
  assertEquals(normalizePhone("+254 725 232 692"), "+254725232692");
  assertEquals(normalizePhone("254725232692@s.whatsapp.net"), "+254725232692");
  assertEquals(normalizePhone("0110123456"), "+254110123456");
  assertEquals(normalizePhone("abc"), null);
});

Deno.test("STOP, greetings, menu numbers, human requests", () => {
  assert(isStop("STOP")); assert(isStop(" acha ")); assert(!isStop("stop by tomorrow"));
  assert(isGreeting("Hi")); assert(isGreeting("habari yako")); assert(!isGreeting("price of land"));
  assertEquals(menuChoice("2"), 2); assertEquals(menuChoice(" 3. "), 3); assertEquals(menuChoice("12"), null);
  assert(wantsHuman("can I talk to a human please", ["human", "agent"]));
  assert(!wantsHuman("humanity", ["human"]));
});

Deno.test("Swahili detection", () => {
  assertEquals(detectSwahili("Bei ya nyumba ni ngapi?"), "sw");
  assertEquals(detectSwahili("How much is the house?"), null);
});

Deno.test("renderMenu numbers items and adds a hint", () => {
  const m = renderMenu([{ position: 2, label_en: "Location", label_sw: "Mahali" }, { position: 1, label_en: "Prices", label_sw: null }], "en");
  assertEquals(m, "1. Prices\n2. Location\n\nReply with a number (1, 2).");
});

const FAQS = [
  { id: "f1", question: "What are your prices for house cleaning?", keywords: ["price", "bei", "cost"], answer_en: "From KES 2,500.", answer_sw: "Kuanzia KES 2,500." },
  { id: "f2", question: "Where are you located?", keywords: ["location", "wapi"], answer_en: "Kilimani, Nairobi.", answer_sw: null },
  { id: "f3", question: "What are your opening hours?", keywords: ["hours", "open"], answer_en: "8am to 6pm, Mon to Sat.", answer_sw: null },
];

Deno.test("Q&A matching picks the right answer and ignores noise", () => {
  assertEquals(bestFaq("how much does house cleaning cost", FAQS)?.faq.id, "f1");
  assertEquals(bestFaq("where is your location", FAQS)?.faq.id, "f2");
  assertEquals(bestFaq("are you open on sunday", FAQS)?.faq.id, "f3");
  assertEquals(bestFaq("bei ni ngapi", FAQS)?.faq.id, "f1");
  assert(scoreFaq("my cat is sick", FAQS[0].question, FAQS[0].keywords) < 0.35);
});

// ---------- Reawap ----------
Deno.test("signature: valid passes, tampered and stale fail", async () => {
  const body = '{"id":"evt_1","type":"message.received"}';
  const t = 1_800_000_000;
  const sig = await hmacHex("whsec_test", `${t}.${body}`);
  assert(await verifySignature("whsec_test", `t=${t},v1=${sig}`, body, t + 10));
  assert(!(await verifySignature("whsec_test", `t=${t},v1=${sig}`, body + " ", t + 10)));
  assert(!(await verifySignature("whsec_test", `t=${t},v1=${sig}`, body, t + 600)));
  assert(!(await verifySignature("whsec_test", null, body, t)));
  assert(!(await verifySignature("wrong", `t=${t},v1=${sig}`, body, t)));
});

Deno.test("parseInbound keeps customer messages, drops own and group messages", () => {
  const base = { id: "evt", type: "message.received", numberId: "num_1" };
  const m = parseInbound({ ...base, data: { id: "m1", direction: "inbound", from: "254700000001", contact: { phone: "254700000001", name: "Cate" }, type: "text", text: "Hi" } });
  assertEquals(m?.providerMessageId, "m1"); assertEquals(m?.name, "Cate"); assertEquals(m?.text, "Hi");
  assertEquals(parseInbound({ ...base, data: { id: "m2", direction: "outbound", from: "x", text: "Hi" } }), null);
  assertEquals(parseInbound({ ...base, data: { id: "m3", direction: "inbound", from: "x", chatId: "123@g.us", text: "Hi" } }), null);
  assertEquals(parseInbound({ ...base, type: "message.sent", data: { id: "m4" } }), null);
});

// ---------- decide ----------
function ctx(over: Partial<Context> = {}): Context {
  return {
    now: new Date("2026-12-21T09:00:00Z"), text: "hi", messageType: "text", subscriptionState: "active", isLive: true,
    testNumbers: [], contactPhone: "+254700000001", contactLang: "en", optedOut: false, consentGiven: true,
    isStaff: false, hasStaff: true, isOpenNow: true, pausedUntil: null, isFirstMessage: false,
    settings: { welcome_en: "Welcome to Sparkle!", welcome_sw: "Karibu Sparkle!", consent_en: "We keep your number to reply. Send STOP to opt out.", consent_sw: "", fallback_en: "", fallback_sw: "", away_en: "We're closed now; we open at 8am.", away_sw: "", handover_keywords: ["agent", "human", "mtu", "call me"], match_threshold: 0.35 },
    menu: [{ position: 1, label_en: "Prices", label_sw: "Bei", action: "answer", answer_en: "From KES 2,500.", answer_sw: "Kuanzia KES 2,500." }],
    faqs: FAQS, ...over,
  };
}
const replies = (d: ReturnType<typeof decide>) => d.actions.filter((a) => a.kind === "reply").map((a) => (a as { text: string }).text);

Deno.test("account and test-mode gates stay silent", () => {
  assertEquals(decide(ctx({ subscriptionState: "paused" })).reason, "account_inactive");
  assertEquals(decide(ctx({ testNumbers: ["+254711111111"] })).reason, "test_mode");
  assertEquals(decide(ctx({ testNumbers: ["+254700000001"], isLive: false })).reason, "welcome");
  assertEquals(decide(ctx({ isLive: false })).reason, "not_live");
  assertEquals(decide(ctx({ isStaff: true })).reason, "staff");
  assertEquals(decide(ctx({ messageType: "reaction", text: "" })).reason, "ignored_type");
  assertEquals(decide(ctx({ subscriptionState: "grace" })).reason, "welcome");
});

Deno.test("STOP opts out once; START opts back in", () => {
  const d = decide(ctx({ text: "STOP" }));
  assertEquals(d.reason, "opt_out"); assert(d.actions.some((a) => a.kind === "opt_out"));
  assertEquals(decide(ctx({ text: "price?", optedOut: true })).actions.length, 0);
  assertEquals(decide(ctx({ text: "START", optedOut: true })).reason, "opt_in");
});

Deno.test("first contact gets consent notice before the answer", () => {
  const d = decide(ctx({ text: "where are you located", consentGiven: false, isFirstMessage: true }));
  assertEquals(d.reason, "faq");
  assertEquals(replies(d), ["We keep your number to reply. Send STOP to opt out.", "Kilimani, Nairobi."]);
  assert(d.actions.some((a) => a.kind === "consent_given"));
});

Deno.test("menu number, Q&A, Swahili, welcome, fallback", () => {
  assertEquals(replies(decide(ctx({ text: "1" }))), ["From KES 2,500."]);
  assertEquals(replies(decide(ctx({ text: "what are your opening hours" }))), ["8am to 6pm, Mon to Sat."]);
  const sw = decide(ctx({ text: "bei ni ngapi tafadhali" }));
  assertEquals(replies(sw), ["Kuanzia KES 2,500."]);
  assert(sw.actions.some((a) => a.kind === "set_language"));
  assertEquals(replies(decide(ctx({ text: "hello" })))[0], "Welcome to Sparkle!\n\n1. Prices\n\nReply with a number (1).");
  const fb = decide(ctx({ text: "my cat is sick" }));
  assertEquals(fb.reason, "fallback");
  assert(replies(fb)[0].startsWith("Sorry, I didn't catch that."));
});

Deno.test("paused (handed over) chats stay silent", () => {
  assertEquals(decide(ctx({ pausedUntil: new Date("2026-12-22T00:00:00Z") })).reason, "handed_over");
});

// ---------- phase 1 ----------
Deno.test("business hours in Nairobi time", () => {
  const hours = { mon: [["08:00", "18:00"]] as [string, string][], sat: [] as [string, string][] };
  assert(isOpen(new Date("2026-12-21T06:30:00Z"), hours));            // Mon 09:30 EAT
  assert(!isOpen(new Date("2026-12-21T16:30:00Z"), hours));           // Mon 19:30 EAT
  assert(!isOpen(new Date("2026-12-26T08:00:00Z"), hours));           // Sat, no hours
  assert(isOpen(new Date("2026-12-26T08:00:00Z"), {}));               // no hours set = always open
});

Deno.test("staff commands", () => {
  assertEquals(parseStaffCommand("ACCEPT 4821"), { cmd: "accept", code: "4821" });
  assertEquals(parseStaffCommand("done #4821"), { cmd: "done", code: "4821" });
  assertEquals(parseStaffCommand("accept it"), null);
  const d = decide(ctx({ isStaff: true, text: "DONE 1234" }));
  assertEquals(d.reason, "staff_command");
  assertEquals(d.actions, [{ kind: "staff_command", cmd: "done", code: "1234" }]);
});

Deno.test("handover: asking for a person, menu item, photos; none without staff", () => {
  assertEquals(decide(ctx({ text: "can I talk to a human" })).reason, "handover_keyword");
  assertEquals(decide(ctx({ text: "nataka mtu tafadhali" })).reason, "handover_keyword");
  const menu = [{ position: 4, label_en: "Talk to us", label_sw: null, action: "handover" as const, answer_en: null, answer_sw: null }];
  assertEquals(decide(ctx({ text: "4", menu })).reason, "handover_menu");
  assertEquals(decide(ctx({ text: "", messageType: "image" })).reason, "handover_media");
  assertEquals(decide(ctx({ text: "", messageType: "sticker" })).reason, "ignored_sticker");
  const none = decide(ctx({ text: "human please", hasStaff: false }));
  assertEquals(none.reason, "no_staff_keyword");
  assertEquals(replies(none), ["Thanks! A member of our team will get back to you soon."]);
});

Deno.test("away message is added when closed, not to direct answers", () => {
  assert(replies(decide(ctx({ text: "hello", isOpenNow: false })))[0].startsWith("We're closed now; we open at 8am."));
  assertEquals(replies(decide(ctx({ text: "1", isOpenNow: false }))), ["From KES 2,500."]);
});

Deno.test("reactions are dropped before storage", () => {
  assertEquals(parseInbound({ id: "e", type: "message.received", numberId: "n", data: { id: "r1", type: "reaction", from: "254700000001", text: "" } }), null);
});

// ---- handover follow-up and suspension

Deno.test("follow-up: remind, then pass on or tell the owner, never chase accepted chats", () => {
  const base = { state: "assigned", step: 1, canEscalate: true, otherStaff: true, openNow: true };
  assertEquals(nextFollowUp(base), "remind");
  assertEquals(nextFollowUp({ ...base, step: 2 }), "reassign");
  assertEquals(nextFollowUp({ ...base, step: 2, canEscalate: false }), "tell_owner");
  assertEquals(nextFollowUp({ ...base, step: 2, otherStaff: false }), "tell_owner");
  assertEquals(nextFollowUp({ ...base, step: 3 }), "tell_owner");
  assertEquals(nextFollowUp({ ...base, state: "accepted" }), "stop");
  assertEquals(nextFollowUp({ ...base, state: "done", step: 2 }), "stop");
  assertEquals(nextFollowUp({ ...base, openNow: false }), "later");
});

Deno.test("suspended business gets no replies", () => {
  assertEquals(decide(ctx({ suspended: true, text: "hi" })).reason, "suspended");
});
