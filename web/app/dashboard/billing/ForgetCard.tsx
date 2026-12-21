"use client";
import { useTransition } from "react";
import { forgetCard } from "@/lib/billing";
import { Button } from "@/components/ui";

export function ForgetCard({ tenantId }: { tenantId: string }) {
  const [pending, start] = useTransition();
  return (
    <Button variant="ghost" disabled={pending} onClick={() => start(async () => {
      if (confirm("Turn off automatic renewal and remove your saved card?")) await forgetCard(tenantId);
    })}>{pending ? "Removing…" : "Turn off and remove card"}</Button>
  );
}
