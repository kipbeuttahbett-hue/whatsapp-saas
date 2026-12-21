"use client";
import { useState, useTransition } from "react";
import { cancelSubscription, type FormState, resumeSubscription } from "@/lib/actions";
import { Button, Notice } from "@/components/ui";

export function CancelBox({ cancelled }: { cancelled: boolean }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<FormState>();
  return (
    <div className="space-y-3">
      {cancelled
        ? <Button disabled={pending} onClick={() => start(async () => setMsg(await resumeSubscription()))}>{pending ? "…" : "Keep my subscription"}</Button>
        : <Button variant="danger" disabled={pending} onClick={() => start(async () => {
            if (confirm("Cancel your subscription? Your bot stops at the end of the period you've paid for.")) setMsg(await cancelSubscription());
          })}>{pending ? "…" : "Cancel subscription"}</Button>}
      {msg?.error && <Notice tone="error">{msg.error}</Notice>}
      {msg?.ok && <Notice tone="ok">{msg.ok}</Notice>}
    </div>
  );
}
