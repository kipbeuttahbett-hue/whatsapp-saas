import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-xl border border-line bg-white p-5 sm:p-6 ${className}`}>{children}</section>;
}

export function Button({ variant = "primary", className = "", ...p }: ComponentProps<"button"> & { variant?: "primary" | "ghost" | "danger" }) {
  const styles = {
    primary: "bg-brand text-white hover:bg-brand-dark disabled:opacity-60",
    ghost: "border border-line bg-white text-ink hover:border-brand",
    danger: "border border-alert/30 bg-white text-alert hover:bg-alert/5",
  }[variant];
  return <button {...p} className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition ${styles} ${className}`} />;
}

export function LinkButton({ href, children, variant = "primary" }: { href: string; children: ReactNode; variant?: "primary" | "ghost" }) {
  const styles = variant === "primary" ? "bg-brand text-white hover:bg-brand-dark" : "border border-line bg-white text-ink hover:border-brand";
  return <Link href={href} className={`inline-flex items-center justify-center rounded-lg px-4 py-2.5 text-sm font-semibold ${styles}`}>{children}</Link>;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-sm font-semibold text-ink">{label}</span>
      {hint && <span className="mt-0.5 block text-xs text-ink-soft">{hint}</span>}
      <div className="mt-1.5">{children}</div>
    </label>
  );
}

const inputCls = "w-full rounded-lg border border-line bg-white px-3 py-2.5 text-sm text-ink placeholder:text-ink-soft/60 focus:border-brand focus:outline-none";
export function Input(p: ComponentProps<"input">) { return <input {...p} className={`${inputCls} ${p.className ?? ""}`} />; }
export function Textarea(p: ComponentProps<"textarea">) { return <textarea rows={3} {...p} className={`${inputCls} ${p.className ?? ""}`} />; }
export function Select(p: ComponentProps<"select">) { return <select {...p} className={`${inputCls} ${p.className ?? ""}`} />; }

export function Notice({ tone = "info", children }: { tone?: "info" | "ok" | "warn" | "error"; children: ReactNode }) {
  const styles = {
    info: "border-brand/20 bg-brand/5 text-ink",
    ok: "border-live/25 bg-live/5 text-live",
    warn: "border-warn/25 bg-warn/5 text-warn",
    error: "border-alert/25 bg-alert/5 text-alert",
  }[tone];
  return <div role={tone === "error" ? "alert" : "status"} className={`rounded-lg border px-4 py-3 text-sm ${styles}`}>{children}</div>;
}

export function Logo({ dark = false }: { dark?: boolean }) {
  return (
    <span className={`font-display text-xl font-semibold tracking-tight ${dark ? "text-white" : "text-ink"}`}>
      juza<span className="text-accent">.</span>
    </span>
  );
}
