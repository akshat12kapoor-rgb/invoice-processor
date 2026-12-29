import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Header, PasscodeDialog } from "@/components/ui";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Invoice processing",
  description: "Reads vendor invoices, checks them against purchase orders and explains each decision.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
      <body className="min-h-dvh font-sans">
        <Header />
        <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">{children}</main>
        <PasscodeDialog />
      </body>
    </html>
  );
}
