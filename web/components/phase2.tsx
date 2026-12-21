"use client";
// Editors for AI replies, lead questions, follow-ups and booking times.
import { useState, useTransition } from "react";
import {
  addFlowMenuItem, addLeadQuestion, removeLeadQuestion, saveAi, saveBookingHours, saveFollowUp, saveLeadOptions,
  setUpLeadQuestions, updateLeadQuestion,
} from "@/lib/phase2";
import type { FormState } from "@/lib/actions";
import { ActionForm } from "./ActionForm";
import { Button, Field, Input, Notice, Select, Textarea } from "./ui";

type Row = Record<string, any>;

function Result({ s }: { s?: FormState }) {
  if (s?.error) return <Notice tone="error">{s.error}</Notice>;
  if (s?.ok) return <Notice tone="ok">{s.ok}</Notice>;
  return null;
}

export function ActionButton({ run, children, variant = "ghost" }: { run: () => Promise<FormState>; children: React.ReactNode; variant?: "ghost" | "primary" }) {
  const [pending, start] = useTransition();
  const [s, setS] = useState<FormState>();
  return (
    <div className="space-y-2">
      <Button variant={variant} disabled={pending} onClick={() => start(async () => setS(await run()))}>{pending ? "…" : children}</Button>
      <Result s={s} />
    </div>
  );
}

// ---------------------------------------------------------------- AI

export function AiEditor({ enabled, notes, used, cap }: { enabled: boolean; notes: string; used: number; cap: number }) {
  const pct = cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 0;
  return (
    <ActionForm action={saveAi}>
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" name="ai_enabled" defaultChecked={enabled} className="mt-1" />
        <span><span className="font-semibold">Use AI when the bot doesn't know the answer</span><br />
          <span className="text-ink-soft">It answers only from your questions, menu, hours and the notes below. If it isn't sure, it passes the chat to your team.</span></span>
      </label>
      {cap !== 0 && (
        <div>
          <div className="flex justify-between text-xs text-ink-soft"><span>AI replies this month</span><span>{used.toLocaleString("en-KE")} of {cap < 0 ? "unlimited" : cap.toLocaleString("en-KE")}</span></div>
          {cap > 0 && <div className="mt-1 h-1.5 rounded-full bg-line"><div className={`h-1.5 rounded-full ${pct >= 90 ? "bg-warn" : "bg-brand"}`} style={{ width: `${pct}%` }} /></div>}
        </div>
      )}
      <Field label="Notes for the AI" hint="Facts customers ask about that aren't in your questions: services, landmarks, delivery areas, how you like to sound. Don't put anything private here.">
        <Textarea name="ai_notes" rows={5} defaultValue={notes} maxLength={2000}
          placeholder="We're on the 2nd floor of Yaya Centre, opposite the lifts. We do walk-ins until 5pm. Keep replies friendly and short." />
      </Field>
    </ActionForm>
  );
}

// ---------------------------------------------------------------- lead questions

const TYPES = [
  { v: "text", l: "Any answer" }, { v: "number", l: "Amount or number" }, { v: "choice", l: "Pick from choices" }, { v: "phone", l: "Phone number" },
];
const optionsText = (o: Row[]) => (o ?? []).map((x) => (x.points ? `${x.label}: ${x.points}` : x.label)).join(", ");

export function LeadQuestionsEditor({ questions, hasFlow, before }: { questions: Row[]; hasFlow: boolean; before: boolean }) {
  const [type, setType] = useState("text");
  if (!hasFlow) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-ink-soft">The bot asks these before passing a customer to your team, and saves the answers as a lead. We'll start you with name, need and budget.</p>
        <ActionButton run={setUpLeadQuestions} variant="primary">Turn on lead questions</ActionButton>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <ActionForm action={saveLeadOptions}>
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" name="lead_before_handover" defaultChecked={before} className="mt-1" />
          <span><span className="font-semibold">Ask these before passing a chat to my team</span><br />
            <span className="text-ink-soft">Customers who answered in the last 30 days go straight through. Anyone can type "agent" to skip.</span></span>
        </label>
      </ActionForm>

      <ol className="space-y-3">
        {questions.map((q, i) => (
          <li key={q.id} className="rounded-lg border border-line p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-semibold">Question {i + 1} · {TYPES.find((t) => t.v === q.answer_type)?.l ?? q.answer_type}</span>
              <ActionButton run={async () => { await removeLeadQuestion(q.id); return undefined; }}>Remove</ActionButton>
            </div>
            <ActionForm action={updateLeadQuestion}>
              <input type="hidden" name="id" value={q.id} />
              <input type="hidden" name="answer_type" value={q.answer_type} />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Question (English)"><Input name="prompt_en" defaultValue={q.prompt_en} required /></Field>
                <Field label="Question (Swahili)"><Input name="prompt_sw" defaultValue={q.prompt_sw ?? ""} /></Field>
              </div>
              {q.answer_type === "choice" && (
                <Field label="Choices" hint="Separate with commas. Add points after a colon to score hot leads, e.g. Cash: 30.">
                  <Input name="options" defaultValue={optionsText(q.options)} />
                </Field>
              )}
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="is_required" defaultChecked={q.is_required} /> Customer must answer</label>
            </ActionForm>
          </li>
        ))}
      </ol>

      <div className="rounded-lg border border-dashed border-line p-4">
        <h3 className="mb-3 text-sm font-semibold">Add a question</h3>
        <ActionForm action={addLeadQuestion} submit="Add question" resetOnOk>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Question (English)"><Input name="prompt_en" placeholder="Which area are you looking in?" required /></Field>
            <Field label="Question (Swahili)"><Input name="prompt_sw" placeholder="Unatafuta eneo gani?" /></Field>
          </div>
          <Field label="Type of answer">
            <Select name="answer_type" value={type} onChange={(e) => setType(e.target.value)}>
              {TYPES.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
            </Select>
          </Field>
          {type === "choice" && (
            <Field label="Choices" hint="Separate with commas. Optional points after a colon, e.g. Cash: 30, Loan: 10.">
              <Input name="options" placeholder="This week: 40, This month: 20, Just looking" />
            </Field>
          )}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="is_required" defaultChecked /> Customer must answer</label>
        </ActionForm>
      </div>
      <ActionButton run={() => addFlowMenuItem("lead")}>Add "Leave your details" to the menu</ActionButton>
    </div>
  );
}

// ---------------------------------------------------------------- follow-ups

export function FollowUpEditor({ en, sw, count }: { en: string; sw: string; count: number }) {
  return (
    <ActionForm action={saveFollowUp}>
      <p className="text-sm text-ink-soft">
        If a customer stops answering the bot's questions, we send this {count === 1 ? "once, a day later" : `up to ${count} times: after 1, 3 and 7 days`},
        during your opening hours, then repeat the question. We never message customers who didn't start a chat.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Follow-up (English)"><Textarea name="followup_en" defaultValue={en} required /></Field>
        <Field label="Follow-up (Swahili)"><Textarea name="followup_sw" defaultValue={sw} /></Field>
      </div>
    </ActionForm>
  );
}

// ---------------------------------------------------------------- booking times

const DAYS = [["mon", "Monday"], ["tue", "Tuesday"], ["wed", "Wednesday"], ["thu", "Thursday"], ["fri", "Friday"], ["sat", "Saturday"], ["sun", "Sunday"]];

export function BookingHoursEditor({ slots, minutes }: { slots: Record<string, string[]>; minutes: number }) {
  return (
    <div className="space-y-4">
      <ActionForm action={saveBookingHours} submit="Save booking times">
        <p className="text-sm text-ink-soft">List the start times customers can book each day. One customer per time. Leave a day empty if you don't take bookings then.</p>
        <div className="space-y-2">
          {DAYS.map(([k, label]) => (
            <div key={k} className="grid grid-cols-[7rem_1fr] items-center gap-2 text-sm">
              <span>{label}</span>
              <Input name={k} defaultValue={(slots?.[k] ?? []).join(", ")} placeholder="09:00, 10:00, 11:00, 14:00" aria-label={`${label} booking times`} />
            </div>
          ))}
        </div>
        <Field label="Each booking lasts (minutes)"><Input name="slot_minutes" type="number" min={10} max={480} defaultValue={minutes} className="max-w-32" /></Field>
      </ActionForm>
      <ActionButton run={() => addFlowMenuItem("booking")}>Add "Book an appointment" to the menu</ActionButton>
    </div>
  );
}
