"use client";
import { useActionState, useState, useTransition } from "react";
import { addSuggestedFaqs, type FormState, type SuggestState, suggestFaqs } from "@/lib/actions";
import { Button, Field, Notice, Textarea } from "./ui";

/** Owner describes the business, gets draft Q&As, ticks the useful ones, adds them. */
export function SuggestFaqs({ room }: { room: number }) {
  const [state, ask, asking] = useActionState<SuggestState, FormData>(suggestFaqs, undefined);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [result, setResult] = useState<FormState>();
  const [adding, start] = useTransition();
  const faqs = state?.faqs ?? [];
  const limitHit = room >= 0 && picked.size > room;

  return (
    <div className="space-y-4 rounded-lg bg-mist p-4">
      <form action={(f) => { setPicked(new Set()); setResult(undefined); ask(f); }} className="space-y-3">
        <Field label="Describe your business" hint="What you sell, where you are, your hours, how customers pay and get their order. We'll suggest questions your customers ask.">
          <Textarea name="description" rows={4} required minLength={15}
            placeholder="We're a salon in Kilimani. We do braids, weaves and nails. Open Mon to Sat 8am to 7pm. Customers pay by M-Pesa. Walk-ins welcome but booking is better." />
        </Field>
        <Button type="submit" variant="ghost" disabled={asking}>{asking ? "Thinking…" : faqs.length ? "Suggest again" : "Suggest questions"}</Button>
      </form>
      {state?.error && <Notice tone="error">{state.error}</Notice>}

      {faqs.length > 0 && (
        <div className="space-y-3">
          <p className="text-sm text-ink-soft">
            Tick the ones you want. Anything in [brackets] is for you to fill in after adding.
            {room >= 0 && ` You have room for ${room} more on your plan.`}
          </p>
          <ul className="space-y-2">
            {faqs.map((q, i) => (
              <li key={i}>
                <label className={`flex cursor-pointer gap-3 rounded-lg border bg-white p-3 ${picked.has(i) ? "border-brand" : "border-line"}`}>
                  <input type="checkbox" className="mt-1" checked={picked.has(i)} onChange={() => {
                    const n = new Set(picked); if (n.has(i)) n.delete(i); else n.add(i); setPicked(n);
                  }} />
                  <span className="text-sm">
                    <span className="block font-semibold">{q.question}</span>
                    <span className="block text-ink-soft">{q.answer_en}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {limitHit && <Notice tone="warn">Your plan has room for {room} more. Untick some, or upgrade to Biashara for unlimited questions.</Notice>}
          {result?.error && <Notice tone="error">{result.error}</Notice>}
          {result?.ok && <Notice tone="ok">{result.ok}</Notice>}
          <Button disabled={!picked.size || limitHit || adding} onClick={() => start(async () => {
            setResult(await addSuggestedFaqs(faqs.filter((_, i) => picked.has(i))));
            setPicked(new Set());
          })}>{adding ? "Adding…" : `Add ${picked.size || ""} selected`.replace("  ", " ")}</Button>
        </div>
      )}
    </div>
  );
}
