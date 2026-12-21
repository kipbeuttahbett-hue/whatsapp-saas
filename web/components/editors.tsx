"use client";
// Editors for the bot's content and team. Used by the setup wizard and the dashboard.
import { useState, useTransition } from "react";
import {
  addFaq, addMenuItem, addStaff, removeFaq, removeMenuItem, removeStaff, saveHours, saveMessages,
  saveTestNumbers, setStaffActive, updateFaq, updateMenuItem,
} from "@/lib/actions";
import { DAYS } from "@/lib/templates";
import { displayPhone } from "@/lib/phone";
import { ActionForm } from "./ActionForm";
import { SuggestFaqs } from "./SuggestFaqs";
import { Field, Input, Select, Textarea } from "./ui";

type Row = Record<string, any>;

function SmallButton({ onClick, children, danger }: { onClick: () => void; children: React.ReactNode; danger?: boolean }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" disabled={pending} onClick={() => start(onClick)}
      className={`text-xs font-semibold ${danger ? "text-alert" : "text-brand"} disabled:opacity-50`}>
      {pending ? "…" : children}
    </button>
  );
}

// ------------------------------------------------------------------ staff

export function StaffEditor({ staff }: { staff: Row[] }) {
  return (
    <div className="space-y-5">
      {staff.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {staff.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div>
                <p className={`text-sm font-semibold ${s.is_active ? "" : "text-ink-soft line-through"}`}>{s.name}</p>
                <p className="text-xs text-ink-soft">{displayPhone(s.phone_e164)}{s.is_active ? "" : " · off duty"}</p>
              </div>
              <div className="flex gap-4">
                <SmallButton onClick={() => setStaffActive(s.id, !s.is_active)}>{s.is_active ? "Set off duty" : "Set on duty"}</SmallButton>
                <SmallButton danger onClick={() => { if (confirm(`Remove ${s.name}?`)) return removeStaff(s.id); }}>Remove</SmallButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ActionForm action={addStaff} submit="Add staff member" resetOnOk className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <Field label="Name"><Input name="name" placeholder="Wanjiru" required /></Field>
        <Field label="Their WhatsApp number"><Input name="phone" type="tel" placeholder="0712 345 678" required /></Field>
      </ActionForm>
    </div>
  );
}

// ------------------------------------------------------------------ messages

export function MessagesEditor({ s }: { s: Row }) {
  const pair = (key: string, label: string, hint: string) => (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={`${label} (English)`} hint={hint}><Textarea name={`${key}_en`} defaultValue={s[`${key}_en`]} /></Field>
      <Field label={`${label} (Swahili)`} hint="Sent when the customer writes in Swahili."><Textarea name={`${key}_sw`} defaultValue={s[`${key}_sw`]} /></Field>
    </div>
  );
  return (
    <ActionForm action={saveMessages}>
      {pair("welcome", "Welcome", "The first reply. Your menu is added below it.")}
      {pair("consent", "Privacy notice", "Sent once to each new customer.")}
      {pair("away", "When you're closed", "Shown above the menu outside opening hours.")}
      {pair("fallback", "When the bot doesn't understand", "Shown above the menu.")}
      <Field label="Minutes before we chase a staff member who hasn't accepted" hint="We remind them, then pass the chat on or tell you. 5 to 1440 minutes.">
        <Input name="handover_timeout_min" type="number" min={5} max={1440} defaultValue={s.handover_timeout_min ?? 30} className="max-w-32" />
      </Field>
      <Field label="Hours the bot stays quiet after a handover" hint="Your staff member takes over the chat for this long. 1 to 168 hours.">
        <Input name="handover_pause_hrs" type="number" min={1} max={168} defaultValue={s.handover_pause_hrs ?? 48} className="max-w-32" />
      </Field>
    </ActionForm>
  );
}

// ------------------------------------------------------------------ opening hours

export function HoursEditor({ hours }: { hours: Record<string, [string, string][]> }) {
  const always = !hours || Object.keys(hours).length === 0;
  const [mode, setMode] = useState(always ? "always" : "set");
  return (
    <ActionForm action={saveHours}>
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2"><input type="radio" name="mode" value="always" checked={mode === "always"} onChange={() => setMode("always")} /> Open all the time</label>
        <label className="flex items-center gap-2"><input type="radio" name="mode" value="set" checked={mode === "set"} onChange={() => setMode("set")} /> Set opening hours</label>
      </div>
      {mode === "set" && (
        <div className="space-y-2">
          {DAYS.map((d) => {
            const slot = hours?.[d.key]?.[0];
            const open = always ? !["sun"].includes(d.key) : Boolean(slot);
            return (
              <div key={d.key} className="grid grid-cols-[7rem_1fr_1fr] items-center gap-2 text-sm">
                <label className="flex items-center gap-2"><input type="checkbox" name={`${d.key}_open`} defaultChecked={open} /> {d.label}</label>
                <Input type="time" name={`${d.key}_from`} defaultValue={slot?.[0] ?? "08:00"} aria-label={`${d.label} opens`} />
                <Input type="time" name={`${d.key}_to`} defaultValue={slot?.[1] ?? "18:00"} aria-label={`${d.label} closes`} />
              </div>
            );
          })}
          <p className="text-xs text-ink-soft">Times are Nairobi time. The bot still answers when you're closed, with your "closed" message first.</p>
        </div>
      )}
    </ActionForm>
  );
}

// ------------------------------------------------------------------ menu

export function MenuEditor({ items }: { items: Row[] }) {
  const [action, setAction] = useState("answer");
  const sorted = [...items].sort((a, b) => a.position - b.position);
  return (
    <div className="space-y-5">
      <ol className="space-y-3">
        {sorted.map((m) => (
          <li key={m.id} className="rounded-lg border border-line p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-semibold">Option {m.position}: {m.action === "handover" ? "passes the chat to your team" : m.action === "flow" ? "starts questions (lead details or booking)" : "sends an answer"}</span>
              <SmallButton danger onClick={() => removeMenuItem(m.id)}>Remove</SmallButton>
            </div>
            <ActionForm action={updateMenuItem}>
              <input type="hidden" name="id" value={m.id} />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Label (English)"><Input name="label_en" defaultValue={m.label_en} required /></Field>
                <Field label="Label (Swahili)"><Input name="label_sw" defaultValue={m.label_sw ?? ""} /></Field>
                {m.action === "answer" && <>
                  <Field label="Answer (English)"><Textarea name="answer_en" defaultValue={m.answer_en ?? ""} /></Field>
                  <Field label="Answer (Swahili)"><Textarea name="answer_sw" defaultValue={m.answer_sw ?? ""} /></Field>
                </>}
              </div>
            </ActionForm>
          </li>
        ))}
      </ol>
      {sorted.length < 9 && (
        <div className="rounded-lg border border-dashed border-line p-4">
          <h3 className="mb-3 text-sm font-semibold">Add a menu option</h3>
          <ActionForm action={addMenuItem} submit="Add option" resetOnOk>
            <Field label="When the customer picks it">
              <Select name="action" value={action} onChange={(e) => setAction(e.target.value)}>
                <option value="answer">Send an answer</option>
                <option value="handover">Pass the chat to your team</option>
              </Select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Label (English)"><Input name="label_en" placeholder="Prices" required /></Field>
              <Field label="Label (Swahili)"><Input name="label_sw" placeholder="Bei" /></Field>
              {action === "answer" && <>
                <Field label="Answer (English)"><Textarea name="answer_en" /></Field>
                <Field label="Answer (Swahili)"><Textarea name="answer_sw" /></Field>
              </>}
            </div>
          </ActionForm>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Q&As

export function FaqEditor({ faqs, max }: { faqs: Row[]; max: number }) {
  const full = max >= 0 && faqs.length >= max;
  return (
    <div className="space-y-5">
      <p className="text-sm text-ink-soft">
        {max < 0 ? `${faqs.length} questions.` : `${faqs.length} of ${max} questions on your plan.`} The bot answers when a customer's
        message is close to a question or contains one of its keywords.
      </p>
      {!full && <SuggestFaqs room={max < 0 ? -1 : max - faqs.length} />}
      <ul className="space-y-3">
        {faqs.map((q) => (
          <li key={q.id} className="rounded-lg border border-line p-4">
            <ActionForm action={updateFaq}>
              <input type="hidden" name="id" value={q.id} />
              <Field label="Question"><Input name="question" defaultValue={q.question} required /></Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Answer (English)"><Textarea name="answer_en" defaultValue={q.answer_en} required /></Field>
                <Field label="Answer (Swahili)"><Textarea name="answer_sw" defaultValue={q.answer_sw ?? ""} /></Field>
              </div>
              <Field label="Keywords" hint="Separate with commas, e.g. price, cost, bei."><Input name="keywords" defaultValue={(q.keywords ?? []).join(", ")} /></Field>
            </ActionForm>
            <div className="mt-2 text-right"><SmallButton danger onClick={() => removeFaq(q.id)}>Remove question</SmallButton></div>
          </li>
        ))}
      </ul>
      {full ? (
        <p className="text-sm text-warn">You've used all {max} questions on your plan. Upgrade to Biashara for unlimited questions.</p>
      ) : (
        <div className="rounded-lg border border-dashed border-line p-4">
          <h3 className="mb-3 text-sm font-semibold">Add a question</h3>
          <ActionForm action={addFaq} submit="Add question" resetOnOk>
            <Field label="Question"><Input name="question" placeholder="Do you deliver to Kitengela?" required /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Answer (English)"><Textarea name="answer_en" required /></Field>
              <Field label="Answer (Swahili)"><Textarea name="answer_sw" /></Field>
            </div>
            <Field label="Keywords" hint="Separate with commas."><Input name="keywords" placeholder="deliver, delivery, peleka" /></Field>
          </ActionForm>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ test numbers

export function TestNumbersEditor({ numbers }: { numbers: string[] }) {
  return (
    <ActionForm action={saveTestNumbers} submit="Save test numbers">
      <Field label="Test numbers" hint="One per line, up to 5. While you test, the bot replies only to these numbers, so your real customers see nothing.">
        <Textarea name="numbers" rows={3} defaultValue={(numbers ?? []).map(displayPhone).join("\n")} placeholder="0712 345 678" />
      </Field>
    </ActionForm>
  );
}
