import type { Metadata, Viewport } from "next";
import "@fontsource/poppins/500.css";
import "@fontsource/poppins/600.css";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "JUZA: WhatsApp bots for Kenyan businesses", template: "%s | JUZA" },
  description: "Answer customers on WhatsApp day and night, pass serious buyers to your team, and never lose a lead.",
};
export const viewport: Viewport = { themeColor: "#0A1A3F", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
