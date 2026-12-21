"use client";
import { useState } from "react";
import { createBusiness } from "@/lib/actions";
import { ActionForm } from "@/components/ActionForm";
import { Field, Input, Select } from "@/components/ui";

type Plan = { code: string; name: string; product: string; price_month_kes: number; price_year_kes: number; blurb: string };
const kes = (n: number) => `KES ${n.toLocaleString("en-KE")}`;

export function BusinessStep({ plans }: { plans: Plan[] }) {
  const [industry, setIndustry] = useState("general");
  const [interval, setInterval] = useState<"month" | "year">("month");
  const [plan, setPlan] = useState("soko");
  const shown = plans.filter((p) => p.product === "chatbot" || industry !== "general");

  return (
    <ActionForm action={createBusiness} submit="Continue">
      <Field label="Business name"><Input name="name" placeholder="Mama Njeri Salon" required minLength={2} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Type of business">
          <Select name="industry" value={industry} onChange={(e) => {
            setIndustry(e.target.value);
            if (e.target.value === "general" && plan.startsWith("accelerator")) setPlan("soko");
          }}>
            <option value="general">Shop or service</option>
            <option value="real_estate">Real estate</option>
            <option value="car_yard">Car yard</option>
          </Select>
        </Field>
        <Field label="Town or area"><Input name="location" placeholder="Westlands, Nairobi" /></Field>
      </div>
      <Field label="Main language of your customers">
        <Select name="language" defaultValue="en"><option value="en">English</option><option value="sw">Swahili</option></Select>
      </Field>

      <fieldset>
        <div className="mb-2 flex items-center justify-between">
          <legend className="text-sm font-semibold">Plan</legend>
          <div className="flex rounded-lg border border-line p-0.5 text-xs font-semibold">
            {(["month", "year"] as const).map((i) => (
              <button key={i} type="button" onClick={() => setInterval(i)}
                className={`rounded-md px-3 py-1 ${interval === i ? "bg-ink text-white" : "text-ink-soft"}`}>
                {i === "month" ? "Monthly" : "Yearly: 2 months free"}
              </button>
            ))}
          </div>
        </div>
        <input type="hidden" name="interval" value={interval} />
        <div className="grid gap-2">
          {shown.map((p) => (
            <label key={p.code} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${plan === p.code ? "border-brand bg-brand/5" : "border-line"}`}>
              <input type="radio" name="plan" value={p.code} checked={plan === p.code} onChange={() => setPlan(p.code)} className="mt-1" />
              <span className="flex-1">
                <span className="flex justify-between gap-2 text-sm font-semibold">
                  <span>{p.name}</span>
                  <span>{interval === "month" ? `${kes(p.price_month_kes)} / month` : `${kes(p.price_year_kes)} / year`}</span>
                </span>
                <span className="mt-0.5 block text-xs text-ink-soft">{p.blurb}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    </ActionForm>
  );
}
