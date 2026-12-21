import Link from "next/link";
import { Logo } from "./ui";

export function SiteFooter() {
  return (
    <footer className="border-t border-line bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-8 text-sm text-ink-soft">
        <div className="flex items-center gap-3"><Logo /><span>by Creatives Software, Nairobi</span></div>
        <nav className="flex flex-wrap gap-5">
          <Link href="/#pricing" className="hover:text-ink">Pricing</Link>
          <Link href="/terms" className="hover:text-ink">Terms</Link>
          <Link href="/privacy" className="hover:text-ink">Privacy</Link>
          <Link href="/dpa" className="hover:text-ink">Data processing</Link>
          <Link href="/login" className="hover:text-ink">Log in</Link>
        </nav>
      </div>
    </footer>
  );
}
