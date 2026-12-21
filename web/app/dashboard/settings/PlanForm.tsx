"use client";
import { useState } from "react";
import { changePlan } from "@/lib/actions";
import { ActionForm } from "@/components/ActionForm";
import { Field, Select } from "@/components/ui";

type Plan = { code: string; name: string; price_month_kes: number; price_year_kes: number };
const kes = (n: number) => `KES ${n.toLocaleString("en-KE")}`;

export function PlanForm({ plans, current, interval }: { plans: Plan[]; current: string; interval: "month" | "year" }) {
  const [plan, setPlan] = useState(current);
  const [int, setInt] = useState(interval);
  return (
    <ActionForm action={changePlan} submit="Change plan">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Plan">
          <Select name="plan" value={plan} onChange={(e) => setPlan(e.target.value)}>
            {plans.map((p) => <option key={p.code} value={p.code}>{p.name}: {kes(int === "year" ? p.price_year_kes : p.price_month_kes)} / {int}</option>)}
          </Select>
        </Field>
        <Field label="Billing">
          <Select name="interval" value={int} onChange={(e) => setInt(e.target.value as "month" | "year")}>
            <option value="month">Monthly</option><option value="year">Yearly (2 months free)</option>
          </Select>
        </Field>
      </div>
    </ActionForm>
  );
}
