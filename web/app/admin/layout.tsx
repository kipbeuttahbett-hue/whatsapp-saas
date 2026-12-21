import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { isAdmin } from "@/lib/admin";
import { Logo } from "@/components/ui";
import { Loading } from "@/components/Loading";

export const metadata = { title: { default: "Admin", template: "%s | JUZA admin" }, robots: { index: false } };

async function Guard({ children }: { children: React.ReactNode }) {
  if (!(await isAdmin())) notFound();
  return <>{children}</>;
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex-1">
      <header className="bg-ink text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link href="/admin"><Logo dark /></Link>
          <span className="rounded bg-accent px-1.5 py-0.5 text-[11px] font-semibold">Admin</span>
          <nav className="flex gap-4 text-sm text-white/80">
            <Link href="/admin" className="hover:text-white">Businesses</Link>
            <Link href="/admin/invoices" className="hover:text-white">Invoices</Link>
            <Link href="/admin/numbers" className="hover:text-white">Numbers</Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6"><Suspense fallback={<Loading />}><Guard>{children}</Guard></Suspense></main>
    </div>
  );
}
