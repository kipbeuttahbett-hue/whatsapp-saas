import Link from "next/link";
import { Logo } from "./ui";
import { SiteFooter } from "./SiteFooter";

export const CONTACT_EMAIL = "kipbeuttahbett@gmail.com";
export const UPDATED = "21 December 2026";

export function LegalPage({ title, intro, children }: { title: string; intro: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-4">
          <Link href="/"><Logo /></Link>
          <Link href="/login" className="text-sm font-semibold">Log in</Link>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-12">
        <h1 className="text-3xl font-semibold">{title}</h1>
        <p className="mt-2 text-sm text-ink-soft">Last updated {UPDATED}</p>
        <p className="mt-6 text-ink-soft">{intro}</p>
        <div className="legal mt-8 space-y-8 text-[15px] leading-relaxed">{children}</div>
      </main>
      <SiteFooter />
    </div>
  );
}

export function S({ title, children }: { title: string; children: React.ReactNode }) {
  return <section><h2 className="mb-2 text-lg font-semibold">{title}</h2><div className="space-y-3 text-ink/90">{children}</div></section>;
}

export function List({ items }: { items: React.ReactNode[] }) {
  return <ul className="list-disc space-y-1.5 pl-5">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>;
}
