import type { Metadata } from "next";
import { Logo } from "@/components/ui";
import { NewPasswordForm } from "./NewPasswordForm";

export const metadata: Metadata = { title: "Choose a new password" };

export default function ResetPasswordPage() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center"><Logo /></div>
        <div className="rounded-xl border border-line bg-white p-6">
          <h1 className="mb-6 text-xl font-semibold">Choose a new password</h1>
          <NewPasswordForm />
        </div>
      </div>
    </main>
  );
}
