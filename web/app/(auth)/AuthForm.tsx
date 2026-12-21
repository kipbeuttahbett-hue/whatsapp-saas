"use client";
import Link from "next/link";
import { useActionState } from "react";
import { type AuthState, signIn, signUp } from "./actions";
import { Button, Field, Input, Notice } from "@/components/ui";

export function AuthForm({ mode, next }: { mode: "login" | "signup"; next?: string }) {
  const [state, action, pending] = useActionState<AuthState, FormData>(mode === "login" ? signIn : signUp, undefined);
  if (state?.message) return <Notice tone="ok">{state.message}</Notice>;
  return (
    <form action={action} className="space-y-4">
      {mode === "signup" && (
        <>
          <Field label="Your name"><Input name="full_name" autoComplete="name" required /></Field>
          <Field label="Your phone number" hint="We use it for account alerts only."><Input name="phone" type="tel" placeholder="07XX XXX XXX" autoComplete="tel" /></Field>
        </>
      )}
      <Field label="Email"><Input name="email" type="email" autoComplete="email" required /></Field>
      <Field label="Password" hint={mode === "signup" ? "At least 8 characters." : undefined}>
        <Input name="password" type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} required minLength={8} />
      </Field>
      {mode === "login" && <p className="-mt-2 text-right text-xs"><Link className="text-brand" href="/forgot-password">Forgot your password?</Link></p>}
      {next && <input type="hidden" name="next" value={next} />}
      {state?.error && <Notice tone="error">{state.error}</Notice>}
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "Please wait…" : mode === "login" ? "Log in" : "Create account"}
      </Button>
      {mode === "signup" && (
        <p className="text-center text-xs text-ink-soft">
          By creating an account you agree to our <Link className="text-brand" href="/terms">terms</Link>, <Link className="text-brand" href="/privacy">privacy notice</Link> and <Link className="text-brand" href="/dpa">data processing agreement</Link>.
        </p>
      )}
      <p className="text-center text-sm text-ink-soft">
        {mode === "login"
          ? <>New to JUZA? <Link className="font-semibold text-brand" href="/signup">Create an account</Link></>
          : <>Already have an account? <Link className="font-semibold text-brand" href="/login">Log in</Link></>}
      </p>
    </form>
  );
}
