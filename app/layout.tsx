import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import { DemoBanner } from "@/components/DemoBanner";
import { SiteHeader } from "@/components/SiteHeader";
import { WalletBanner } from "@/components/WalletBanner";
import { WalletProvider } from "@/components/WalletProvider";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "CrowdSignal — Paid local information on Stellar Testnet",
  description:
    "CrowdSignal lets people pay for timely, evidence-backed local information, with rewards held and released transparently through Stellar. Testnet demo.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>
        <DemoBanner />
        <WalletProvider>
          <SiteHeader />
          <WalletBanner />
          <main
            id="main-content"
            className="mx-auto w-full max-w-6xl flex-1 px-4 py-8"
          >
            {children}
          </main>
        </WalletProvider>
        <footer className="border-border bg-surface text-muted border-t px-4 py-6 text-xs">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
            <p>
              CrowdSignal · Stellar Testnet · Live Supabase rows, DEMO DATA
              fixtures, and local browser drafts are labelled separately;
              Testnet escrow funding is live (unaudited test deployment).
            </p>
            <div className="flex gap-4">
              <a
                href="https://github.com/CrowdSignal-app"
                className="hover:text-foreground underline"
              >
                GitHub
              </a>
              <Link
                href="/requests"
                className="hover:text-foreground underline"
              >
                Public requests
              </Link>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
