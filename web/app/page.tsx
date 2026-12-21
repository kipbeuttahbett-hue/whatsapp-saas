import type { Metadata } from "next";
import Link from "next/link";
import { publicPlans, type PublicPlan } from "@/lib/plans";
import { LinkButton, Logo } from "@/components/ui";
import { SiteFooter } from "@/components/SiteFooter";

export const metadata: Metadata = {
  title: { absolute: "JUZA: a WhatsApp bot for your business, on your own number" },
  description: "JUZA answers your customers on WhatsApp in English and Swahili, day and night, and passes serious buyers to your team. From KES 1,500 a month.",
};

const kes = (n: number) => `KES ${n.toLocaleString("en-KE")}`;

// Features that work today vs. ones in the product lock that ship in later phases (shown as "coming soon")
function features(p: PublicPlan): { text: string; soon?: boolean }[] {
  const l = p.limits;
  const n = (k: string) => Number(l[k] ?? 0);
  const out: { text: string; soon?: boolean }[] = [];
  out.push({ text: n("faqs") < 0 ? "Unlimited questions and answers" : `Up to ${n("faqs")} questions and answers` });
  out.push({ text: "Menu, opening hours, English and Swahili" });
  out.push({ text: "Handover to your team's own WhatsApp" });
  if (l.staff_escalation) out.push({ text: "Chats passed on if staff don't reply" });
  if (n("channels") > 1) out.push({ text: `Up to ${n("channels")} WhatsApp numbers`, soon: true });
  if (n("ai_replies_month") > 0) out.push({ text: `AI-assisted replies (${n("ai_replies_month").toLocaleString("en-KE")} a month)`, soon: true });
  if (l.lead_capture) out.push({ text: "Collects leads with your own questions", soon: true });
  if (n("follow_ups") > 0) out.push({ text: `${n("follow_ups")} automatic follow-up${n("follow_ups") > 1 ? "s" : ""} for quiet customers`, soon: true });
  if (n("campaigns") !== 0) out.push({ text: n("campaigns") < 0 ? "Unlimited ad campaigns" : `${n("campaigns")} ad campaigns with their own questions`, soon: true });
  if (l.bookings) out.push({ text: "Bookings and viewings", soon: true });
  if (l.weekly_report) out.push({ text: "Weekly report", soon: true });
  return out;
}

function Plan({ p, featured }: { p: PublicPlan; featured?: boolean }) {
  return (
    <div className={`flex flex-col rounded-xl border bg-white p-6 ${featured ? "border-brand ring-1 ring-brand" : "border-line"}`}>
      <h3 className="text-lg font-semibold">{p.name}</h3>
      <p className="mt-3"><span className="font-display text-3xl font-semibold">{kes(p.price_month_kes)}</span><span className="text-sm text-ink-soft"> a month</span></p>
      <p className="text-xs text-ink-soft">or {kes(p.price_year_kes)} a year (2 months free)</p>
      <ul className="mt-5 flex-1 space-y-2 text-sm">
        {features(p).map((f) => (
          <li key={f.text} className={`flex gap-2 ${f.soon ? "text-ink-soft" : ""}`}>
            <span aria-hidden className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${f.soon ? "border border-ink-soft" : "bg-live"}`} />
            <span>{f.text}{f.soon && <span className="ml-1 text-xs">(coming soon)</span>}</span>
          </li>
        ))}
      </ul>
      <div className="mt-6"><LinkButton href="/signup" variant={featured ? "primary" : "ghost"}>Start with {p.name}</LinkButton></div>
    </div>
  );
}

function Bubble({ me, children, note }: { me?: boolean; children: React.ReactNode; note?: string }) {
  return (
    <div className={`flex ${me ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[85%] rounded-lg px-3 py-2 text-[13px] leading-snug shadow-sm ${me ? "bg-[#D9FDD3]" : "bg-white"}`}>
        {children}
        {note && <p className="mt-1 text-right text-[10px] text-ink-soft">{note}</p>}
      </div>
    </div>
  );
}

export default async function Home() {
  const plans = await publicPlans();
  const chat = plans.filter((p) => p.product === "chatbot");
  const accel = plans.filter((p) => p.product === "accelerator");

  return (
    <div className="flex flex-1 flex-col">
      <header className="bg-ink">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-5">
          <Logo dark />
          <nav className="flex items-center gap-5 text-sm">
            <a href="#pricing" className="text-white/80 hover:text-white">Pricing</a>
            <Link href="/login" className="text-white/80 hover:text-white">Log in</Link>
            <Link href="/signup" className="rounded-lg bg-white px-3 py-2 font-semibold text-ink">Sign up</Link>
          </nav>
        </div>

        <section className="mx-auto grid max-w-6xl items-center gap-12 px-4 pb-20 pt-10 md:grid-cols-[1.1fr_1fr]">
          <div>
            <h1 className="text-4xl font-semibold leading-[1.1] text-white sm:text-5xl">Answer every WhatsApp customer, even at 2am.</h1>
            <p className="mt-5 max-w-lg text-lg text-white/75">
              JUZA replies on your own WhatsApp number in English and Swahili, answers the questions you get every day,
              and passes serious buyers straight to your team.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-4">
              <Link href="/signup" className="rounded-lg bg-accent px-5 py-3 font-semibold text-white hover:brightness-95">Set up your bot</Link>
              <span className="text-sm text-white/60">From {kes(chat[0]?.price_month_kes ?? 1500)} a month · pay by M-Pesa</span>
            </div>
          </div>

          <figure aria-label="Example WhatsApp chat with a JUZA bot" className="mx-auto w-full max-w-sm overflow-hidden rounded-2xl border border-white/10 shadow-2xl">
            <div className="flex items-center gap-3 bg-[#075E54] px-4 py-3 text-white">
              <div className="grid h-8 w-8 place-items-center rounded-full bg-white/20 text-xs font-semibold">KH</div>
              <div><p className="text-sm font-semibold">Kilimani Homes</p><p className="text-[11px] text-white/70">online</p></div>
            </div>
            <div className="space-y-2 bg-[#EFEAE2] p-3">
              <Bubble me note="21:47">Habari, mna 2 bedroom ya kupanga Kilimani?</Bubble>
              <Bubble note="21:47">Habari! Ndiyo, tuna 2 bedroom Kilimani kuanzia KES 45,000 kwa mwezi.<br /><br />1. Nyumba za kuuza<br />2. Nyumba za kupanga<br />3. Panga kutembelea<br />4. Ongea na mtu<br /><br />Jibu kwa nambari (1, 2, 3, 4).</Bubble>
              <Bubble me note="21:48">3</Bubble>
              <Bubble note="21:48">Asante! Nimempa Wanjiru wa timu yetu ujumbe wako. Atakujibu hivi karibuni.</Bubble>
            </div>
            <figcaption className="bg-[#EFEAE2] px-3 pb-3 text-center text-[11px] text-ink-soft">The customer writes in Swahili; the bot answers in Swahili and hands over to a person.</figcaption>
          </figure>
        </section>
      </header>

      <main className="flex-1">
        <section className="mx-auto max-w-6xl px-4 py-20">
          <h2 className="max-w-xl text-3xl font-semibold">Set up in an afternoon, on the number your customers already have.</h2>
          <ol className="mt-10 grid gap-8 md:grid-cols-3">
            {[
              ["Tell us about your business", "Pick your type of business and describe what you sell. We suggest the questions your customers ask, with draft answers you edit."],
              ["Link your WhatsApp", "Scan a code with the phone that has your business number, the same way you open WhatsApp Web. No new number, no app to install."],
              ["Add your team, test, go live", "Add the staff who take over chats. Test from your own phone, then switch it on for every customer."],
            ].map(([t, d], i) => (
              <li key={t} className="border-t-2 border-ink pt-4">
                <p className="font-display text-sm font-semibold text-brand">Step {i + 1}</p>
                <h3 className="mt-1 text-lg font-semibold">{t}</h3>
                <p className="mt-2 text-sm text-ink-soft">{d}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="bg-white">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-20 md:grid-cols-2">
            <div>
              <h2 className="text-3xl font-semibold">What happens when a customer messages you</h2>
              <p className="mt-4 text-ink-soft">The bot replies in seconds with your welcome and a numbered menu. It answers the questions you've set, in the customer's language. When someone asks for a person, sends a photo or picks "talk to us", the chat goes to the next person on your team, on their own WhatsApp, with a summary and a link to reply.</p>
            </div>
            <dl className="grid gap-6 sm:grid-cols-2">
              {[
                ["Your number, your customers", "Customers keep chatting with the number they know. Nothing changes for them."],
                ["Your team stays in WhatsApp", "Staff get handovers on their own phones and reply as usual. No new app to learn."],
                ["Closed? Still answered", "Outside your hours the bot says when you're back and still answers the basics."],
                ["Customers can opt out", "Anyone can send STOP. We never send bulk messages from your number."],
              ].map(([t, d]) => <div key={t}><dt className="font-semibold">{t}</dt><dd className="mt-1 text-sm text-ink-soft">{d}</dd></div>)}
            </dl>
          </div>
        </section>

        <section id="pricing" className="mx-auto max-w-6xl scroll-mt-6 px-4 py-20">
          <h2 className="text-3xl font-semibold">Pricing</h2>
          <p className="mt-2 text-ink-soft">Pay monthly or yearly by M-Pesa or card. Change or cancel any time from your dashboard.</p>
          <div className="mt-8 grid gap-5 md:grid-cols-3">{chat.map((p, i) => <Plan key={p.code} p={p} featured={i === 1} />)}</div>

          {accel.length > 0 && (
            <div className="mt-16">
              <h3 className="text-2xl font-semibold">Ad Lead Accelerator, for real estate and car yards</h3>
              <p className="mt-2 max-w-2xl text-ink-soft">Running Click-to-WhatsApp ads? Every lead gets an instant reply, your qualifying questions, and the serious ones go straight to a salesperson. You run the ads and pay Meta directly.</p>
              <div className="mt-8 grid gap-5 md:grid-cols-2 lg:w-2/3">{accel.map((p) => <Plan key={p.code} p={p} />)}</div>
            </div>
          )}
        </section>

        <section className="bg-ink">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-6 px-4 py-14">
            <p className="max-w-xl text-2xl font-semibold text-white">Stop losing customers who message after you've closed.</p>
            <Link href="/signup" className="rounded-lg bg-accent px-5 py-3 font-semibold text-white hover:brightness-95">Set up your bot</Link>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
