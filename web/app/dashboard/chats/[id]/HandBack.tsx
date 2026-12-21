"use client";
import { useState, useTransition } from "react";
import { handBack } from "@/lib/actions";
import { Button } from "@/components/ui";

export function HandBack({ conversationId }: { conversationId: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string>();
  return (
    <div className="text-right">
      <Button variant="ghost" disabled={pending} onClick={() => start(async () => {
        const r = await handBack(conversationId);
        setMsg(r?.error ?? r?.ok);
      })}>{pending ? "…" : "Hand back to the bot"}</Button>
      {msg && <p className="mt-1 text-xs text-ink-soft">{msg}</p>}
    </div>
  );
}
