import { deepStrictEqual as eq, ok } from "node:assert";
import { fallbackSuggestions, parseSuggestions } from "./suggest.ts";

Deno.test("parses clean model JSON and drops bad items", () => {
  const raw = JSON.stringify({ faqs: [
    { question: "How much is a haircut?", answer_en: "From [your price].", answer_sw: "Kuanzia [bei yako].", keywords: ["Price", "bei", "x"] },
    { question: "?", answer_en: "too short question" },
    { question: "How much is a haircut?", answer_en: "Duplicate." },
    { question: "Where are you?", answer_en: "" },
  ] });
  const out = parseSuggestions(raw);
  eq(out.length, 1);
  eq(out[0].keywords, ["price", "bei"]);
});

Deno.test("finds JSON wrapped in text, rejects junk", () => {
  ok(parseSuggestions('Here you go: {"faqs":[{"question":"Do you deliver?","answer_en":"Yes, within [areas]."}]} thanks').length === 1);
  eq(parseSuggestions("no json here"), []);
});

Deno.test("templates match the business description", () => {
  const salon = fallbackSuggestions("Ladies salon in Kilimani, braids and nails, we deliver hair products", "general");
  ok(salon.some((s) => s.question.includes("appointment")));
  ok(salon.some((s) => s.question.includes("deliver")));
  const cars = fallbackSuggestions("We sell imported Toyota and Mazda", "car_yard");
  ok(cars.some((s) => s.question.includes("test drive")));
  ok(cars.length <= 10 && cars.every((s) => s.answer_sw.length > 0));
});
