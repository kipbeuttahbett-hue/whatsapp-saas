import Link from "next/link";
import { Suspense } from "react";
import { getTenantContext } from "@/lib/tenant";
import { Logo } from "@/components/ui";
import { Loading } from "@/components/Loading";

const NAV = [
  { href: "/dashboard", label: "Home" },
  { href: "/dashboard/chats", label: "Chats" },
  { href: "/dashboard/leads", label: "Leads" },
  { href: "/dashboard/bookings", label: "Bookings" },
  { href: "/dashboard/bot", label: "Bot replies" },
  { href: "/dashboard/team", label: "Team" },
  { href: "/dashboard/billing", label: "Billing" },
  { href: "/dashboard/settings", label: "Settings" },
];

async function BusinessName() {
  const ctx = await getTenantContext();
  return <>{ctx.tenant.name}</>;
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col md:flex-row">
      <aside className="bg-ink text-white md:w-56 md:shrink-0">
        <div className="flex items-center justify-between px-5 py-4 md:block">
          <Link href="/dashboard"><Logo dark /></Link>
          <p className="truncate text-xs text-white/60 md:mt-3"><Suspense fallback={null}><BusinessName /></Suspense></p>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-col md:pb-0">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className="whitespace-nowrap rounded-md px-3 py-2 text-sm text-white/80 hover:bg-white/10 hover:text-white">{n.label}</Link>
          ))}
          <form action="/auth/signout" method="post" className="md:mt-4">
            <button className="whitespace-nowrap rounded-md px-3 py-2 text-left text-sm text-white/60 hover:text-white">Log out</button>
          </form>
        </nav>
      </aside>
      <main className="flex-1 px-4 py-6 sm:px-8"><Suspense fallback={<Loading />}>{children}</Suspense></main>
    </div>
  );
}
