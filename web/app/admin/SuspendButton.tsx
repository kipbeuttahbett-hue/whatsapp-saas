"use client";
import { useTransition } from "react";
import { adminSuspend } from "@/lib/admin";

export function SuspendButton({ tenantId, suspended, name }: { tenantId: string; suspended: boolean; name: string }) {
  const [pending, start] = useTransition();
  return (
    <button disabled={pending} className={`text-xs font-semibold ${suspended ? "text-live" : "text-alert"} disabled:opacity-50`}
      onClick={() => start(async () => {
        if (suspended) { await adminSuspend(tenantId, false); return; }
        const reason = prompt(`Pause ${name}'s bot? Customers get no replies until you switch it back on.\n\nReason (kept in the log):`);
        if (reason !== null) await adminSuspend(tenantId, true, reason);
      })}>{pending ? "…" : suspended ? "Switch on" : "Pause"}</button>
  );
}
