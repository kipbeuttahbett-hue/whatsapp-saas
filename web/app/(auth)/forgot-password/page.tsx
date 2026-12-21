import type { Metadata } from "next";
import { ResetRequestForm } from "./ResetRequestForm";

export const metadata: Metadata = { title: "Reset password" };

export default function ForgotPasswordPage() {
  return (
    <>
      <h1 className="mb-1 text-xl font-semibold">Reset your password</h1>
      <p className="mb-6 text-sm text-ink-soft">Enter your email and we'll send you a link to choose a new password.</p>
      <ResetRequestForm />
    </>
  );
}
