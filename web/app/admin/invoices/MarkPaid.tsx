"use client";
import { useActionState } from "react";
import { adminMarkPaid } from "@/lib/admin";
import type { FormState } from "@/lib/actions";

export function MarkPaid({ invoiceId }: { invoiceId: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(adminMarkPaid, undefined);
  if (state?.ok) return <p className="text-sm text-live">{state.ok}</p>;
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="invoice_id" value={invoiceId} />
      <select name="method" className="rounded-lg border border-line px-2 py-1.5 text-sm"><option value="mpesa">M-Pesa</option><option value="bank">Bank</option><option value="other">Other</option></select>
      <input name="ref" required placeholder="Reference, e.g. SLK4H7ABCD" className="w-44 rounded-lg border border-line px-2 py-1.5 text-sm" />
      <button disabled={pending} className="rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-60">{pending ? "…" : "Mark paid"}</button>
      {state?.error && <span className="w-full text-xs text-alert">{state.error}</span>}
    </form>
  );
}
