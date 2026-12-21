import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { feature, getTenantContext } from "@/lib/tenant";
import { displayPhone } from "@/lib/phone";
import { Card } from "@/components/ui";
import { Loading } from "@/components/Loading";
import { BookingActions } from "./BookingActions";

export const metadata: Metadata = { title: "Bookings" };
type Props = { searchParams: Promise<{ show?: string }> };
const fmt = (iso: string) => new Date(iso).toLocaleString("en-KE", { timeZone: "Africa/Nairobi", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const STATE: Record<string, string> = { requested: "Requested", confirmed: "Confirmed", cancelled: "Cancelled", completed: "Done", no_show: "Didn't come" };

export default function BookingsPage(props: Props) {
  return <Suspense fallback={<Loading />}><Bookings {...props} /></Suspense>;
}

async function Bookings({ searchParams }: Props) {
  const { show } = await searchParams;
  const past = show === "past";
  const ctx = await getTenantContext();
  if (!feature(ctx, "bookings")) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <h1 className="text-xl font-semibold">Bookings</h1>
        <Card><p className="text-sm text-ink-soft">On Wekeza, customers book a free time in the chat and get reminders.
          <Link className="ml-1 font-semibold text-brand" href="/dashboard/settings">Change plan</Link></p></Card>
      </div>
    );
  }
  const supabase = await createClient();
  const now = new Date().toISOString();
  let q = supabase.from("bookings").select("id, starts_at, state, note, contacts(name, phone_e164)").eq("tenant_id", ctx.tenant.id).limit(200);
  q = past ? q.lt("starts_at", now).order("starts_at", { ascending: false }) : q.gte("starts_at", now).order("starts_at");
  const { data } = await q;
  const tab = (href: string, label: string, on: boolean) =>
    <Link href={href} className={`rounded-md px-3 py-1.5 text-sm font-semibold ${on ? "bg-ink text-white" : "text-ink-soft hover:text-ink"}`}>{label}</Link>;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Bookings</h1>
        <div className="flex gap-1 rounded-lg border border-line bg-white p-1">{tab("/dashboard/bookings", "Upcoming", !past)}{tab("/dashboard/bookings?show=past", "Past", past)}</div>
      </div>
      <Card className="!p-0">
        {(data ?? []).length === 0 ? (
          <p className="p-6 text-sm text-ink-soft">{past ? "No past bookings." : <>No upcoming bookings. Set your booking times in <Link className="font-semibold text-brand" href="/dashboard/bot#bookings">Bot replies</Link> and add "Book an appointment" to your menu.</>}</p>
        ) : (
          <ul className="divide-y divide-line">
            {(data ?? []).map((b) => {
              const c = b.contacts as unknown as { name: string | null; phone_e164: string };
              return (
                <li key={b.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{fmt(b.starts_at)}</p>
                    <p className="text-sm text-ink-soft">{c.name ?? displayPhone(c.phone_e164)}{b.note ? ` · ${b.note}` : ""}</p>
                  </div>
                  <span className={`text-xs font-semibold ${b.state === "cancelled" || b.state === "no_show" ? "text-alert" : b.state === "completed" ? "text-live" : "text-ink-soft"}`}>{STATE[b.state]}</span>
                  <a href={`https://wa.me/${c.phone_e164.replace(/^\+/, "")}`} target="_blank" rel="noreferrer" className="text-xs font-semibold text-brand">WhatsApp</a>
                  {["confirmed", "requested"].includes(b.state) && <BookingActions id={b.id} past={past} />}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      {!past && <p className="text-xs text-ink-soft">Cancelling here frees the time but doesn't message the customer. Let them know on WhatsApp.</p>}
    </div>
  );
}
