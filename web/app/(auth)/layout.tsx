import Link from "next/link";
import { Logo } from "@/components/ui";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <Link href="/" className="mb-8 block text-center"><Logo /></Link>
        <div className="rounded-xl border border-line bg-white p-6">{children}</div>
      </div>
    </main>
  );
}
