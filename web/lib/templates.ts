// Starter content per industry. Clients edit everything after setup.
type Faq = { question: string; answer_en: string; answer_sw: string; keywords: string[] };
type Menu = { label_en: string; label_sw: string; action: "answer" | "handover"; answer_en?: string; answer_sw?: string };
export type Template = { welcome_en: string; welcome_sw: string; menu: Menu[]; faqs: Faq[] };

export const CONSENT_EN = "Hi! We keep your number and messages only to reply to you. Send STOP any time to stop messages.";
export const CONSENT_SW = "Habari! Tunahifadhi nambari na ujumbe wako ili tu kukujibu. Tuma ACHA wakati wowote kusimamisha ujumbe.";
export const AWAY_EN = "We're closed right now, but here is what I can help with:";
export const AWAY_SW = "Tumefunga kwa sasa, lakini naweza kukusaidia na haya:";
export const FALLBACK_EN = "Sorry, I didn't catch that. Here is what I can help with:";
export const FALLBACK_SW = "Samahani, sijaelewa. Naweza kukusaidia na haya:";

const talk: Menu = { label_en: "Talk to a person", label_sw: "Ongea na mtu", action: "handover" };

export const TEMPLATES: Record<string, Template> = {
  general: {
    welcome_en: "Hello! Thanks for messaging {business}. How can we help?",
    welcome_sw: "Habari! Asante kwa kuwasiliana na {business}. Tukusaidie vipi?",
    menu: [
      { label_en: "Prices", label_sw: "Bei", action: "answer", answer_en: "Add your prices here.", answer_sw: "Weka bei zako hapa." },
      { label_en: "Location and hours", label_sw: "Mahali na saa", action: "answer", answer_en: "Add your location and opening hours here.", answer_sw: "Weka mahali na saa zako hapa." },
      talk,
    ],
    faqs: [
      { question: "How much does it cost?", answer_en: "Add your prices here.", answer_sw: "Weka bei zako hapa.", keywords: ["price", "cost", "how much", "bei", "ngapi"] },
      { question: "Where are you located?", answer_en: "Add your location here.", answer_sw: "Weka mahali ulipo hapa.", keywords: ["location", "where", "wapi"] },
      { question: "Do you deliver?", answer_en: "Add your delivery details here.", answer_sw: "Weka maelezo ya kusafirisha hapa.", keywords: ["deliver", "delivery", "peleka"] },
    ],
  },
  real_estate: {
    welcome_en: "Hello! Welcome to {business}. Looking to buy or rent?",
    welcome_sw: "Habari! Karibu {business}. Unatafuta kununua au kupanga?",
    menu: [
      { label_en: "Houses for sale", label_sw: "Nyumba za kuuza", action: "answer", answer_en: "Add the homes you have for sale here.", answer_sw: "Weka nyumba za kuuza hapa." },
      { label_en: "Houses to rent", label_sw: "Nyumba za kupanga", action: "answer", answer_en: "Add the homes you have to rent here.", answer_sw: "Weka nyumba za kupanga hapa." },
      { label_en: "Book a viewing", label_sw: "Panga kutembelea", action: "handover" },
      talk,
    ],
    faqs: [
      { question: "What is the price?", answer_en: "Add your price range here.", answer_sw: "Weka bei zako hapa.", keywords: ["price", "cost", "bei", "ngapi"] },
      { question: "Where is the property located?", answer_en: "Add the locations here.", answer_sw: "Weka mahali hapa.", keywords: ["location", "where", "wapi"] },
      { question: "Do you accept mortgage or installments?", answer_en: "Add your payment options here.", answer_sw: "Weka njia za kulipa hapa.", keywords: ["mortgage", "installment", "deposit", "awamu"] },
    ],
  },
  car_yard: {
    welcome_en: "Hello! Welcome to {business}. Which car are you looking for?",
    welcome_sw: "Habari! Karibu {business}. Unatafuta gari gani?",
    menu: [
      { label_en: "Cars in stock", label_sw: "Magari yaliyopo", action: "answer", answer_en: "Add the cars you have in stock here.", answer_sw: "Weka magari yaliyopo hapa." },
      { label_en: "Financing", label_sw: "Mkopo", action: "answer", answer_en: "Add your financing options here.", answer_sw: "Weka njia za mkopo hapa." },
      { label_en: "Book a test drive", label_sw: "Panga kujaribu gari", action: "handover" },
      talk,
    ],
    faqs: [
      { question: "What is the price of the car?", answer_en: "Add your prices here.", answer_sw: "Weka bei hapa.", keywords: ["price", "cost", "bei", "ngapi"] },
      { question: "Do you offer financing?", answer_en: "Add your financing options here.", answer_sw: "Weka njia za mkopo hapa.", keywords: ["finance", "financing", "loan", "deposit", "mkopo"] },
      { question: "Do you accept trade-in?", answer_en: "Add your trade-in policy here.", answer_sw: "Weka sera ya kubadilishana hapa.", keywords: ["trade", "trade-in", "exchange", "badilisha"] },
    ],
  },
};

export const DAYS = [
  { key: "mon", label: "Monday" }, { key: "tue", label: "Tuesday" }, { key: "wed", label: "Wednesday" },
  { key: "thu", label: "Thursday" }, { key: "fri", label: "Friday" }, { key: "sat", label: "Saturday" }, { key: "sun", label: "Sunday" },
];
