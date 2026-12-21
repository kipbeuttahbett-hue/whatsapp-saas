"use client";
import { useActionState } from "react";
import { type PayState, payNow } from "@/lib/billing";
import { Button, Notice } from "./ui";

export function PayButton({ tenantId, amount, offerCard = true }: { tenantId: string; amount: string; offerCard?: boolean }) {
  const [state, action, pending] = useActionState<PayState, FormData>(payNow, undefined);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="tenant_id" value={tenantId} />
      {offerCard && (
        <label className="flex items-start gap-2 text-sm text-ink-soft">
          <input type="checkbox" name="save_card" className="mt-0.5" />
          <span>If I pay by card, renew automatically each period. You can turn this off any time.</span>
        </label>
      )}
      {state?.error && <Notice tone="error">{state.error}</Notice>}
      <Button type="submit" disabled={pending} className="w-full sm:w-auto">
        {pending ? "Opening payment page…" : `Pay ${amount} by M-Pesa or card`}
      </Button>
      <p className="text-xs text-ink-soft">You'll go to Paystack's secure page. For M-Pesa, you get a prompt on your phone to enter your PIN.</p>
    </form>
  );
}
