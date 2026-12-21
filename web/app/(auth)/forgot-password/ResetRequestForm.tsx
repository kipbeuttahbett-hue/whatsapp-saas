"use client";
import Link from "next/link";
import { useActionState } from "react";
import { type AuthState, requestReset } from "../actions";
import { Button, Field, Input, Notice } from "@/components/ui";

export function ResetRequestForm() {
  const [state, action, pending] = useActionState<AuthState, FormData>(requestReset, undefined);
  if (state?.message) return <Notice tone="ok">{state.message}</Notice>;
  return (
    <form action={action} className="space-y-4">
      <Field label="Email"><Input name="email" type="email" autoComplete="email" required /></Field>
      {state?.error && <Notice tone="error">{state.error}</Notice>}
      <Button type="submit" disabled={pending} className="w-full">{pending ? "Sending…" : "Send reset link"}</Button>
      <p className="text-center text-sm text-ink-soft"><Link className="font-semibold text-brand" href="/login">Back to log in</Link></p>
    </form>
  );
}
