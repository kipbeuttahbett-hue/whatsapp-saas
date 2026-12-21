import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthForm } from "../AuthForm";

export const metadata: Metadata = { title: "Log in" };

type Props = { searchParams: Promise<{ next?: string; error?: string }> };

export default function LoginPage(props: Props) {
  return (
    <>
      <h1 className="mb-1 text-xl font-semibold">Log in</h1>
      <p className="mb-6 text-sm text-ink-soft">Manage your WhatsApp bot.</p>
      <Suspense fallback={<AuthForm mode="login" />}><LoginForm {...props} /></Suspense>
    </>
  );
}

async function LoginForm({ searchParams }: Props) {
  const { next, error } = await searchParams;
  return (
    <>
      {error && <p className="mb-4 text-sm text-alert">That link has expired. Log in or ask for a new one.</p>}
      <AuthForm mode="login" next={next} />
    </>
  );
}
