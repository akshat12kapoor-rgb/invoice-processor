import type { Metadata } from "next";
import { IBM_Plex_Sans } from "next/font/google";
import { Nav, PasscodeDialog } from "@/components/ui";
import "./globals.css";

// The rupee sign is in the extended Latin set.
const plex = IBM_Plex_Sans({ variable: "--font-plex", subsets: ["latin", "latin-ext"] });

export const metadata: Metadata = {
  title: { default: "Invoice processing", template: "%s | Invoice processing" },
  description: "Reads vendor invoices, checks them against purchase orders and explains each decision.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${plex.variable} antialiased`}>
      <body className="min-h-dvh font-sans text-sm lg:grid lg:grid-cols-[12.5rem_minmax(0,1fr)]">
        <a href="#main" className="sr-only z-10 rounded bg-surface px-4 py-2 font-semibold text-info focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
          Skip to the page
        </a>
        <Nav />
        <main id="main" tabIndex={-1} className="min-w-0 px-4 pt-4 pb-10 outline-none lg:px-6 lg:pt-6">
          {children}
        </main>
        <PasscodeDialog />
      </body>
    </html>
  );
}
