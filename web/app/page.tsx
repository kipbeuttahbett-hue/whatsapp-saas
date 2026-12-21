import Link from "next/link";
import { LinkButton, Logo } from "@/components/ui";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-5">
        <Logo />
        <Link href="/login" className="text-sm font-semibold text-ink">Log in</Link>
      </header>
      <section className="mx-auto w-full max-w-5xl px-4 py-16">
        <h1 className="max-w-2xl text-4xl font-semibold leading-tight sm:text-5xl">Answer every WhatsApp customer, even at 2am.</h1>
        <p className="mt-5 max-w-xl text-lg text-ink-soft">JUZA replies on your own WhatsApp number, in English and Swahili, and passes serious buyers straight to your team.</p>
        <div className="mt-8"><LinkButton href="/signup">Set up your bot</LinkButton></div>
      </section>
    </main>
  );
}
