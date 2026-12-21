"use client";
import { useTransition } from "react";
import { setLeadState } from "@/lib/phase2";

export function LeadStatus({ id, state, options }: { id: string; state: string; options: Record<string, string> }) {
  const [pending, start] = useTransition();
  return (
    <select aria-label="Lead status" defaultValue={state} disabled={pending}
      className="rounded-lg border border-line bg-white px-2 py-1 text-xs"
      onChange={(e) => start(async () => { await setLeadState(id, e.target.value as "new" | "accepted" | "won" | "lost"); })}>
      {Object.entries(options).filter(([k]) => k !== "handed_over" || state === "handed_over").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
    </select>
  );
}
