"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { type LinkResult, linkStatus, startLink, unlink } from "@/lib/connect";
import { Button, Notice } from "./ui";

/** Shows the QR code, refreshes it, and reports when the phone is linked. */
export function ConnectWhatsApp({ tenantId, connected, phone, onDone, channelId, addNew }: {
  tenantId: string; connected: boolean; phone?: string | null; onDone?: () => void; channelId?: string; addNew?: boolean;
}) {
  // Once a new number is created, keep talking about that one
  const target = useRef<{ channelId?: string; addNew?: boolean }>({ channelId, addNew });
  const [state, setState] = useState<LinkResult>({ status: connected ? "connected" : "idle", phone });
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stop = () => { if (timer.current) clearInterval(timer.current); timer.current = null; };
  const poll = useCallback(() => {
    stop();
    let ticks = 0;
    timer.current = setInterval(async () => {
      ticks += 1;
      if (ticks > 100) { stop(); setState({ status: "expired" }); return; } // about 5 minutes
      const r = await linkStatus(tenantId, { channelId: target.current.channelId });
      if (r.status === "error") return;
      setState((prev) => ({ ...r, qr: r.qr ?? prev.qr }));
      if (r.status === "connected") { stop(); onDone?.(); }
      if (r.status === "banned") stop();
    }, 3000);
  }, [tenantId, onDone]);
  useEffect(() => stop, []);

  async function begin() {
    setBusy(true);
    const r = await startLink(tenantId, target.current);
    if (r.channel_id) target.current = { channelId: r.channel_id };
    setBusy(false);
    setState(r);
    if (r.status !== "error") poll();
  }

  if (state.status === "connected") {
    return (
      <div className="space-y-4">
        <Notice tone="ok">WhatsApp is linked{state.phone ? ` to ${state.phone}` : ""}. Your bot can now receive messages.</Notice>
        <Button variant="danger" disabled={busy} onClick={async () => {
          if (!confirm("Unlink this WhatsApp number? The bot stops replying until you link it again.")) return;
          setBusy(true); setState(await unlink(tenantId, { channelId: target.current.channelId })); setBusy(false);
        }}>Unlink number</Button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-soft">
        <li>Open WhatsApp or WhatsApp Business on the phone that has your business number.</li>
        <li>Tap the three dots (Android) or Settings (iPhone), then <strong className="text-ink">Linked devices</strong>.</li>
        <li>Tap <strong className="text-ink">Link a device</strong> and point the phone at the code below.</li>
      </ol>
      {state.status === "banned" && <Notice tone="error">WhatsApp has blocked this number. Contact support before trying again.</Notice>}
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.status === "expired" && <Notice tone="warn">The code expired. Get a new one when your phone is ready.</Notice>}
      {state.qr ? (
        <div className="flex flex-col items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={state.qr} alt="WhatsApp link code" width={264} height={264} className="rounded-lg border border-line bg-white p-2" />
          <p className="text-xs text-ink-soft">The code refreshes every 20 seconds. Keep this page open.</p>
        </div>
      ) : (
        <Button onClick={begin} disabled={busy}>{busy ? "Getting your code…" : "Show link code"}</Button>
      )}
      <p className="text-xs text-ink-soft">
        Use a number your customers already know. Keep the phone charged and online; if it stays offline for 14 days,
        WhatsApp unlinks it and you'll need to scan again.
      </p>
    </div>
  );
}
