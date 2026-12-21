"use client";
import { useState, useTransition } from "react";
import { setLive } from "@/lib/actions";
import { Button, Notice } from "@/components/ui";

export function LiveSwitch({ live }: { live: boolean }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ error?: string; ok?: string }>();
  return (
    <div className="space-y-3">
      <Button variant={live ? "danger" : "primary"} disabled={pending} onClick={() => start(async () => {
        if (live && !confirm("Pause the bot? Customers get no replies until you switch it back on.")) return;
        setMsg(await setLive(!live));
      })}>{pending ? "…" : live ? "Pause the bot" : "Go live"}</Button>
      {msg?.error && <Notice tone="error">{msg.error}</Notice>}
      {msg?.ok && <Notice tone="ok">{msg.ok}</Notice>}
    </div>
  );
}
