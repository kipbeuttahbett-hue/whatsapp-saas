// "Describe your business" -> suggested questions and answers for the bot.
// Suggestions are drafts: the owner ticks the ones they want and edits them before customers see anything.

export type Suggestion = { question: string; answer_en: string; answer_sw: string; keywords: string[] };

export const SYSTEM_PROMPT = `You help Kenyan small businesses set up a WhatsApp customer-service bot.
Given the owner's description of their business, write the questions their customers most often ask on WhatsApp, with draft answers.

Rules:
- Use only facts the owner gave. Where a fact is missing (a price, address, hours, phone number), write a clear placeholder in square brackets, such as [your price] or [your location]. Never invent prices, places, names or promises.
- Answers are short WhatsApp messages: 1 to 3 sentences, friendly and plain.
- answer_sw is natural Kenyan Swahili with the same meaning and the same placeholders.
- keywords: 3 to 6 lowercase words or short phrases a customer might type, in English and Swahili (e.g. "price", "bei", "ngapi").
- Cover the business's real topics: prices, location, hours, delivery or viewing, payment (M-Pesa), booking, stock or availability, and anything specific to this business.
- Do not include greetings or "talk to a person"; the bot already handles those.
- Return JSON only: {"faqs":[{"question":"...","answer_en":"...","answer_sw":"...","keywords":["..."]}]} with 6 to 10 items.`;

export function userPrompt(description: string, industry: string, businessName: string): string {
  return `Business name: ${businessName}\nType: ${industry.replace("_", " ")}\nOwner's description:\n"""${description.slice(0, 1500)}"""`;
}

const clean = (s: unknown, max: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** Validate model output; drops anything malformed so the UI only ever gets usable items. */
export function parseSuggestions(raw: string): Suggestion[] {
  let data: any;
  try { data = JSON.parse(raw); } catch {
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) return [];
    try { data = JSON.parse(m[0]); } catch { return []; }
  }
  const list = Array.isArray(data) ? data : Array.isArray(data?.faqs) ? data.faqs : [];
  const out: Suggestion[] = [];
  const seen = new Set<string>();
  for (const f of list) {
    const question = clean(f?.question, 200);
    const answer_en = clean(f?.answer_en, 700);
    if (question.length < 5 || answer_en.length < 5) continue;
    const key = question.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const keywords = (Array.isArray(f?.keywords) ? f.keywords : [])
      .map((k: unknown) => clean(k, 40).toLowerCase()).filter((k: string) => k.length > 1).slice(0, 8);
    out.push({ question, answer_en, answer_sw: clean(f?.answer_sw, 700), keywords });
    if (out.length >= 10) break;
  }
  return out;
}

// ---------------------------------------------------------------- fallback when no AI key is set

const T = (question: string, answer_en: string, answer_sw: string, keywords: string[]): Suggestion => ({ question, answer_en, answer_sw, keywords });

const COMMON: Suggestion[] = [
  T("How much does it cost?", "Our prices start from [your starting price]. Tell us what you need and we'll give you an exact price.", "Bei zetu zinaanzia [bei yako ya kuanzia]. Tuambie unachohitaji tukupe bei kamili.", ["price", "cost", "how much", "bei", "ngapi"]),
  T("Where are you located?", "We're at [your location]. Here's a map pin: [map link].", "Tuko [mahali ulipo]. Hii ni ramani: [kiungo cha ramani].", ["location", "where", "directions", "wapi", "mahali"]),
  T("What are your opening hours?", "We're open [your days and hours].", "Tuko wazi [siku na saa zako].", ["hours", "open", "time", "saa", "wazi"]),
  T("How do I pay?", "You can pay by M-Pesa to [Till or Paybill number], or cash at our shop.", "Unaweza kulipa kwa M-Pesa kwa [nambari ya Till au Paybill], au pesa taslimu dukani.", ["pay", "mpesa", "m-pesa", "till", "lipa"]),
];

const BY_TOPIC: { match: RegExp; items: Suggestion[] }[] = [
  { match: /deliver|delivery|boda|ship|send|peleka/i, items: [
    T("Do you deliver?", "Yes, we deliver within [your delivery areas]. Delivery costs [delivery fee] and takes [delivery time].", "Ndiyo, tunapeleka [maeneo]. Gharama ni [ada ya kusafirisha] na inachukua [muda].", ["deliver", "delivery", "peleka", "send"]),
  ] },
  { match: /book|appointment|salon|barber|clinic|spa|nails|beauty|massage/i, items: [
    T("Can I book an appointment?", "Yes. Tell us the service, day and time you'd like, and we'll confirm your slot.", "Ndiyo. Tuambie huduma, siku na saa unayotaka, tutathibitisha nafasi yako.", ["book", "appointment", "slot", "booking", "nafasi"]),
    T("Which services do you offer?", "We offer [list your main services]. Reply with the one you're interested in.", "Tunatoa [huduma zako kuu]. Jibu na ile unayopenda.", ["services", "offer", "huduma"]),
  ] },
  { match: /house|apartment|rent|plot|land|property|real estate|bedroom|bedsitter/i, items: [
    T("Do you have houses to rent?", "Yes, we have [types of units] in [areas] from [rent range] per month. Which area and size are you looking for?", "Ndiyo, tuna [aina za nyumba] katika [maeneo] kuanzia [kodi] kwa mwezi. Unatafuta eneo gani na ukubwa gani?", ["rent", "house", "apartment", "kodi", "nyumba"]),
    T("Can I book a viewing?", "Yes. Tell us which property and when you're free, and our agent will confirm the viewing.", "Ndiyo. Tuambie nyumba gani na lini uko huru, wakala wetu atathibitisha.", ["viewing", "visit", "see", "kutembelea"]),
    T("Do you accept installments or mortgage?", "[Explain your payment plans, deposit and mortgage partners.]", "[Eleza mipango ya malipo, amana na washirika wa mkopo.]", ["installment", "mortgage", "deposit", "awamu"]),
  ] },
  { match: /car|vehicle|yard|toyota|mazda|subaru|import|motor/i, items: [
    T("Which cars do you have in stock?", "We have [models in stock]. Tell us your budget and preferred model and we'll send options.", "Tuna [magari yaliyopo]. Tuambie bajeti yako na aina unayopenda tukutumie chaguo.", ["stock", "cars", "available", "magari"]),
    T("Do you offer car financing?", "Yes, through [financing partners], with a deposit from [deposit amount]. [Add your terms.]", "Ndiyo, kupitia [washirika], na amana kuanzia [kiasi]. [Ongeza masharti.]", ["finance", "loan", "deposit", "mkopo"]),
    T("Can I book a test drive?", "Yes. Tell us the car and when you'd like to come, and we'll confirm.", "Ndiyo. Tuambie gari na lini ungependa kuja, tutathibitisha.", ["test drive", "drive", "kujaribu"]),
    T("Do you accept trade-in?", "[Explain whether you accept trade-ins and how you value them.]", "[Eleza kama mnabadilishana magari na mnavyokadiria thamani.]", ["trade", "trade-in", "exchange", "badilisha"]),
  ] },
  { match: /food|restaurant|cafe|café|cake|bakery|catering|chicken|pizza|hotel/i, items: [
    T("Can I see the menu?", "Here's our menu: [menu or link]. What would you like to order?", "Hii ni menyu yetu: [menyu au kiungo]. Ungependa kuagiza nini?", ["menu", "food", "order", "chakula", "menyu"]),
    T("Do you take orders for events?", "Yes, we cater for events. Tell us the date, number of guests and what you'd like.", "Ndiyo, tunahudumia sherehe. Tuambie tarehe, idadi ya wageni na unachotaka.", ["event", "catering", "order", "sherehe"]),
  ] },
  { match: /shop|stock|sell|clothes|shoes|electronics|phone|boutique|hardware|supplies/i, items: [
    T("Is this item in stock?", "Send us a photo or the name of the item and we'll check if it's available.", "Tutumie picha au jina la bidhaa tuangalie kama ipo.", ["stock", "available", "ipo", "do you have"]),
    T("Do you have a return policy?", "[Explain your return or exchange policy.]", "[Eleza sera yako ya kurudisha au kubadilisha bidhaa.]", ["return", "exchange", "refund", "rudisha"]),
  ] },
];

export function fallbackSuggestions(description: string, industry: string): Suggestion[] {
  const text = `${description} ${industry.replace("_", " ")}`;
  const picked = BY_TOPIC.filter((t) => t.match.test(text)).flatMap((t) => t.items);
  const seen = new Set<string>();
  return [...picked, ...COMMON].filter((s) => (seen.has(s.question) ? false : (seen.add(s.question), true))).slice(0, 10);
}
