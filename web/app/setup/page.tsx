import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Loading } from "@/components/Loading";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext, kes, limit } from "@/lib/tenant";
import { goToStep, setLive } from "@/lib/actions";
import { Button, Card, Logo, Notice } from "@/components/ui";
import { FaqEditor, HoursEditor, MenuEditor, MessagesEditor, StaffEditor, TestNumbersEditor } from "@/components/editors";
import { ConnectWhatsApp } from "@/components/ConnectWhatsApp";
import { BusinessStep } from "./BusinessStep";

export const metadata: Metadata = { title: "Set up your bot" };

const STEPS = ["Your business", "Payment", "Link WhatsApp", "Your team", "Bot replies", "Test and go live"];
const BLURBS: Record<string, string> = {
  soko: "Welcome menu, up to 20 questions and answers, handover to your team.",
  biashara: "Everything in Soko, unlimited questions, lead capture and follow-ups.",
  wekeza: "Everything in Biashara, up to 3 WhatsApp numbers, bookings and reports.",
  accelerator: "For Click-to-WhatsApp ads: qualifies every lead and passes hot ones to your sales team.",
  accelerator_pro: "Accelerator with more campaigns, follow-ups and AI replies.",
};

export default function SetupPage() {
  return <Suspense fallback={<Shell step={0}><Loading /></Shell>}><Setup /></Suspense>;
}

async function Setup() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/setup");
  const { count } = await supabase.from("tenant_members").select("tenant_id", { count: "exact", head: true }).eq("user_id", user.id);

  if (!count) {
    const { data: plans } = await supabase.from("plans").select("code, name, product, price_month_kes, price_year_kes").eq("is_active", true).order("sort_order");
    return (
      <Shell step={1}>
        <Card>
          <h1 className="mb-1 text-xl font-semibold">Tell us about your business</h1>
          <p className="mb-6 text-sm text-ink-soft">We'll fill in starter replies for your type of business. You can change everything later.</p>
          <BusinessStep plans={(plans ?? []).map((p) => ({ ...p, blurb: BLURBS[p.code] ?? "" }))} />
        </Card>
      </Shell>
    );
  }

  const ctx = await getTenantContext({ allowSetup: true });
  if (ctx.tenant.setup_step >= 7) redirect("/dashboard");
  const step = Math.min(6, Math.max(2, ctx.tenant.setup_step));
  const paid = ["active", "grace"].includes(ctx.subscription.state);
  const linked = ctx.channel?.state === "connected";
  const tid = ctx.tenant.id;

  const nav = (canContinue = true, label = "Continue") => (
    <div className="mt-6 flex items-center justify-between">
      {step > 2 ? <form action={goToStep.bind(null, step - 1)}><Button variant="ghost">Back</Button></form> : <span />}
      {step < 6 && <form action={goToStep.bind(null, step + 1)}><Button disabled={!canContinue}>{label}</Button></form>}
    </div>
  );

  let body: React.ReactNode = null;
  if (step === 2) {
    const { data: invoice } = await supabase.from("invoices").select("*").eq("tenant_id", tid).eq("state", "open").order("created_at", { ascending: false }).limit(1).maybeSingle();
    const price = ctx.subscription.interval === "year" ? ctx.plan.price_year_kes : ctx.plan.price_month_kes;
    body = (
      <Card>
        <h1 className="mb-1 text-xl font-semibold">Pay for your plan</h1>
        <p className="mb-6 text-sm text-ink-soft">{ctx.plan.name}, {ctx.subscription.interval === "year" ? "yearly" : "monthly"}: <strong className="text-ink">{kes(invoice?.amount_kes ?? price)}</strong></p>
        {paid
          ? <Notice tone="ok">Payment received. Thank you.</Notice>
          : <Notice tone="info">Online payment by M-Pesa or card opens here shortly. If you've already paid us directly, we'll confirm it and this step will unlock.</Notice>}
        {nav(paid)}
      </Card>
    );
  } else if (step === 3) {
    body = (
      <Card>
        <h1 className="mb-1 text-xl font-semibold">Link your WhatsApp number</h1>
        <p className="mb-6 text-sm text-ink-soft">The bot answers from your own number, so customers keep chatting where they already know you.</p>
        <ConnectWhatsApp tenantId={tid} connected={linked} phone={ctx.channel?.phone_e164} />
        {nav(linked)}
      </Card>
    );
  } else if (step === 4) {
    const { data: staff } = await supabase.from("staff").select("*").eq("tenant_id", tid).order("created_at");
    body = (
      <Card>
        <h1 className="mb-1 text-xl font-semibold">Who takes over from the bot?</h1>
        <p className="mb-6 text-sm text-ink-soft">
          When a customer asks for a person, the bot sends the chat to one of these numbers in turn, with a short summary
          and a link to reply. Add as many people as you like; you can change them any time.
        </p>
        <StaffEditor staff={staff ?? []} />
        {nav((staff ?? []).length > 0, (staff ?? []).length ? "Continue" : "Add at least one person")}
      </Card>
    );
  } else if (step === 5) {
    const [{ data: settings }, { data: menu }, { data: faqs }] = await Promise.all([
      supabase.from("bot_settings").select("*").eq("tenant_id", tid).single(),
      supabase.from("menu_items").select("*").eq("tenant_id", tid),
      supabase.from("faqs").select("*").eq("tenant_id", tid).order("sort_order").order("created_at"),
    ]);
    body = (
      <div className="space-y-5">
        <Card>
          <h1 className="mb-1 text-xl font-semibold">What the bot says</h1>
          <p className="text-sm text-ink-soft">We've filled in starter text. Replace anything that says "Add your…" with your real details.</p>
        </Card>
        <Card><h2 className="mb-4 font-semibold">Menu</h2><MenuEditor items={menu ?? []} /></Card>
        <Card><h2 className="mb-4 font-semibold">Questions and answers</h2><FaqEditor faqs={faqs ?? []} max={limit(ctx, "faqs")} /></Card>
        <Card><h2 className="mb-4 font-semibold">Messages</h2><MessagesEditor s={settings ?? {}} /></Card>
        <Card><h2 className="mb-4 font-semibold">Opening hours</h2><HoursEditor hours={ctx.tenant.business_hours} />
          <p className="mt-6 rounded-lg bg-mist p-3 text-xs text-ink-soft">AI-assisted replies arrive with the Biashara and Wekeza upgrade. Your bot uses your menu and answers until then.</p>
          {nav()}
        </Card>
      </div>
    );
  } else {
    body = (
      <div className="space-y-5">
        <Card>
          <h1 className="mb-1 text-xl font-semibold">Test, then go live</h1>
          <p className="mb-6 text-sm text-ink-soft">
            Add your own number and a colleague's, then send "Hi" to {ctx.channel?.phone_e164 ?? "your business number"} from those phones.
            Try the menu, ask a question, and type "agent" to test the handover.
          </p>
          <TestNumbersEditor numbers={ctx.tenant.test_numbers ?? []} />
        </Card>
        <Card>
          <h2 className="mb-1 font-semibold">Go live</h2>
          <p className="mb-4 text-sm text-ink-soft">The bot will start answering every customer who messages your number. You can pause it at any time from the dashboard.</p>
          {!linked && <div className="mb-4"><Notice tone="warn">Link your WhatsApp number first.</Notice></div>}
          <form action={async () => { "use server"; await setLive(true); }}>
            <Button disabled={!linked || !paid}>Go live</Button>
          </form>
          <div className="mt-6 flex items-center justify-between">
            <form action={goToStep.bind(null, 5)}><Button variant="ghost">Back</Button></form>
            <form action={goToStep.bind(null, 7)}><button className="text-sm font-semibold text-brand">Keep testing, open the dashboard</button></form>
          </div>
        </Card>
      </div>
    );
  }

  return <Shell step={step}>{body}</Shell>;
}

function Shell({ step, children }: { step: number; children: React.ReactNode }) {
  return (
    <div className="flex-1">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-4">
          <Link href="/"><Logo /></Link>
          <form action="/auth/signout" method="post"><button className="text-sm text-ink-soft hover:text-ink">Log out</button></form>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-8">
        <ol className="mb-8 flex gap-1.5" aria-label="Setup progress">
          {STEPS.map((label, i) => (
            <li key={label} className="flex-1">
              <div className={`h-1.5 rounded-full ${i + 1 <= step ? "bg-brand" : "bg-line"}`} />
              <span className={`mt-2 hidden text-xs sm:block ${i + 1 === step ? "font-semibold text-ink" : "text-ink-soft"}`}>{label}</span>
            </li>
          ))}
        </ol>
        <p className="mb-3 text-xs text-ink-soft sm:hidden">Step {step} of 6: {STEPS[step - 1]}</p>
        {children}
      </main>
    </div>
  );
}
