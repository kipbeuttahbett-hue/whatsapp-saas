import type { Metadata } from "next";
import { AuthForm } from "../AuthForm";

export const metadata: Metadata = { title: "Create account" };

export default function SignupPage() {
  return (
    <>
      <h1 className="mb-1 text-xl font-semibold">Create your account</h1>
      <p className="mb-6 text-sm text-ink-soft">Set up your WhatsApp bot in about 20 minutes.</p>
      <AuthForm mode="signup" />
    </>
  );
}
