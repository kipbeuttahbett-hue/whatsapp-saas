"use client";
import { useActionState, type ReactNode } from "react";
import type { FormState } from "@/lib/actions";
import { Button, Notice } from "./ui";

/** A form bound to a server action, with a status line and a submit button. */
export function ActionForm({ action, submit = "Save", children, className = "space-y-4", resetOnOk = false }: {
  action: (s: FormState, f: FormData) => Promise<FormState>;
  submit?: string; children: ReactNode; className?: string; resetOnOk?: boolean;
}) {
  const [state, run, pending] = useActionState<FormState, FormData>(action, undefined);
  return (
    <form action={run} className={className} key={resetOnOk && state?.ok ? state.ok + Date.now() : undefined}>
      {children}
      {state?.error && <Notice tone="error">{state.error}</Notice>}
      {state?.ok && <Notice tone="ok">{state.ok}</Notice>}
      <Button type="submit" disabled={pending}>{pending ? "Saving…" : submit}</Button>
    </form>
  );
}
