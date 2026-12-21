"use client";
import { useActionState } from "react";
import { type AuthState, setNewPassword } from "@/app/(auth)/actions";
import { Button, Field, Input, Notice } from "@/components/ui";

export function NewPasswordForm() {
  const [state, action, pending] = useActionState<AuthState, FormData>(setNewPassword, undefined);
  return (
    <form action={action} className="space-y-4">
      <Field label="New password" hint="At least 8 characters."><Input name="password" type="password" autoComplete="new-password" minLength={8} required /></Field>
      <Field label="Type it again"><Input name="confirm" type="password" autoComplete="new-password" minLength={8} required /></Field>
      {state?.error && <Notice tone="error">{state.error}</Notice>}
      <Button type="submit" disabled={pending} className="w-full">{pending ? "Saving…" : "Save password"}</Button>
    </form>
  );
}
