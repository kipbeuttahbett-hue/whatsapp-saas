import type { Metadata } from "next";
import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext, kes, limit } from "@/lib/tenant";
import { saveBusiness } from "@/lib/actions";
import { renameNumber } from "@/lib/phase2";
import { Card, Field, Input, Notice, Select } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { Loading } from "@/components/Loading";
import { ConnectWhatsApp } from "@/components/ConnectWhatsApp";
import { PlanForm } from "./PlanForm";
import { CancelBox } from "./CancelBox";

export const metadata: Metadata = { title: "Settings" };
const date = (iso?: string | null) => iso ? new Date(iso).toLocaleDateString("en-KE", { timeZone: "Africa/Nairobi", day: "numeric", month: "long", year: "numeric" }) : "";

export default function SettingsPage() {
  return <Suspense fallback={<Loading />}><Settings /></Suspense>;
}

async function Settings() {
  const ctx = await getTenantContext();
  const supabase = await createClient();
  const [{ data: plans }, { data: numbers }] = await Promise.all([
    supabase.from("plans").select("code, name, product, price_month_kes, price_year_kes").eq("is_active", true).order("sort_order"),
    supabase.from("channels").select("id, display_name, phone_e164, state").eq("tenant_id", ctx.tenant.id).neq("state", "removed").order("created_at"),
  ]);
  const maxNumbers = limit(ctx, "channels");
  const owner = ctx.role === "owner";
  const canAdd = owner && (maxNumbers < 0 || (numbers ?? []).length < maxNumbers);
  const sub = ctx.subscription;
  const accelOk = ["real_estate", "car_yard"].includes(ctx.tenant.industry);
  const pendingName = sub.pending_plan_code ? (plans ?? []).find((p) => p.code === sub.pending_plan_code)?.name : null;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <h1 className="text-xl font-semibold">Settings</h1>

      <Card>
        <h2 className="mb-4 font-semibold">Business details</h2>
        {owner ? (
          <ActionForm action={saveBusiness}>
            <Field label="Business name"><Input name="name" defaultValue={ctx.tenant.name} required minLength={2} /></Field>
            <Field label="Town or area"><Input name="location" defaultValue={ctx.tenant.location ?? ""} /></Field>
            <Field label="Main language of your customers">
              <Select name="language" defaultValue={ctx.tenant.default_language}><option value="en">English</option><option value="sw">Swahili</option></Select>
            </Field>
          </ActionForm>
        ) : <p className="text-sm text-ink-soft">{ctx.tenant.name}{ctx.tenant.location ? `, ${ctx.tenant.location}` : ""}</p>}
      </Card>

      <Card>
        <h2 className="mb-1 font-semibold">WhatsApp {(numbers ?? []).length > 1 ? "numbers" : "number"}</h2>
        <p className="mb-4 text-sm text-ink-soft">
          If a phone was reset, logged out or changed, link it again here.{maxNumbers > 1 ? ` Your plan includes up to ${maxNumbers} numbers, for example one per branch.` : ""}
        </p>
        <div className="space-y-5">
          {(numbers ?? []).map((n, i) => (
            <div key={n.id} className={(numbers ?? []).length > 1 ? "rounded-lg border border-line p-4" : ""}>
              {(numbers ?? []).length > 1 && owner && (
                <ActionForm action={renameNumber} submit="Save name" className="mb-4 flex flex-wrap items-end gap-3">
                  <input type="hidden" name="id" value={n.id} />
                  <Field label={`Number ${i + 1} name`}><Input name="display_name" defaultValue={n.display_name ?? ""} placeholder="Westlands branch" /></Field>
                </ActionForm>
              )}
              {owner ? <ConnectWhatsApp tenantId={ctx.tenant.id} channelId={n.id} connected={n.state === "connected"} phone={n.phone_e164} />
                : <p className="text-sm">{n.state === "connected" ? `Linked: ${n.phone_e164}` : "Not linked. Ask the owner to link it."}</p>}
            </div>
          ))}
          {(numbers ?? []).length === 0 && owner && <ConnectWhatsApp tenantId={ctx.tenant.id} connected={false} />}
          {canAdd && (numbers ?? []).length > 0 && (
            <details className="rounded-lg border border-dashed border-line p-4">
              <summary className="cursor-pointer text-sm font-semibold text-brand">Add another number</summary>
              <div className="mt-4"><ConnectWhatsApp tenantId={ctx.tenant.id} connected={false} addNew /></div>
            </details>
          )}
        </div>
      </Card>

      <Card>
        <h2 className="mb-1 font-semibold">Plan</h2>
        <p className="mb-4 text-sm text-ink-soft">
          You're on {ctx.plan.name}, {kes(sub.interval === "year" ? ctx.plan.price_year_kes : ctx.plan.price_month_kes)} per {sub.interval}.
          {pendingName ? ` Changing to ${pendingName} at your next renewal${sub.current_period_end ? ` on ${date(sub.current_period_end)}` : ""}.` : ""}
        </p>
        {owner && !sub.cancelled_at && sub.state !== "cancelled"
          ? <PlanForm plans={(plans ?? []).filter((p) => p.product === "chatbot" || accelOk)} current={sub.pending_plan_code ?? sub.plan_code} interval={sub.pending_interval ?? sub.interval} />
          : !owner ? <p className="text-sm text-ink-soft">Only the owner can change the plan.</p> : null}
        <p className="mt-3 text-xs text-ink-soft">Upgrades: you pay the new price now and switch straight away. Downgrades start at your next renewal.</p>
      </Card>

      {owner && (
        <Card>
          <h2 className="mb-1 font-semibold">Cancel subscription</h2>
          {sub.cancelled_at || sub.state === "cancelled"
            ? <Notice tone="warn">{sub.state === "cancelled" ? "Your subscription has ended." : `Cancelled. Your bot works until ${date(sub.current_period_end)}.`}</Notice>
            : <p className="mb-4 text-sm text-ink-soft">Your bot keeps working until the end of the period you've paid for. We don't refund the rest of a period.</p>}
          <div className="mt-4"><CancelBox cancelled={Boolean(sub.cancelled_at) || sub.state === "cancelled"} /></div>
        </Card>
      )}
    </div>
  );
}
