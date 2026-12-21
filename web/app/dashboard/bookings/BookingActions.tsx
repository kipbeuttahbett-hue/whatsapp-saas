"use client";
import { useTransition } from "react";
import { setBookingState } from "@/lib/phase2";

export function BookingActions({ id, past }: { id: string; past: boolean }) {
  const [pending, start] = useTransition();
  const act = (s: "cancelled" | "completed" | "no_show") => start(async () => { await setBookingState(id, s); });
  return (
    <div className="flex gap-3 text-xs font-semibold">
      {past ? <>
        <button disabled={pending} className="text-live" onClick={() => act("completed")}>Done</button>
        <button disabled={pending} className="text-alert" onClick={() => act("no_show")}>Didn't come</button>
      </> : <button disabled={pending} className="text-alert" onClick={() => { if (confirm("Cancel this booking?")) act("cancelled"); }}>Cancel</button>}
    </div>
  );
}
