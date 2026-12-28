"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useState } from "react";
import { WalletControls } from "./WalletControls";

const NAV = [
  { href: "/requests", label: "Requests" },
  { href: "/requests/new", label: "Create" },
  { href: "/dashboard", label: "Dashboard" },
];

function NavLinks({
  pathname,
  onNavigate,
}: {
  pathname: string | null;
  onNavigate: () => void;
}) {
  return (
    <>
      {NAV.map((item) => {
        const active =
          pathname !== null &&
          (pathname === item.href ||
            (item.href === "/requests" &&
              pathname.startsWith("/requests/") &&
              pathname !== "/requests/new"));
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`text-sm font-medium ${active ? "text-accent underline underline-offset-4" : "text-muted hover:text-foreground"}`}
            onClick={onNavigate}
          >
            {item.label}
          </Link>
        );
      })}
    </>
  );
}

function ActiveNavLinks({ onNavigate }: { onNavigate: () => void }) {
  const pathname = usePathname();
  return <NavLinks pathname={pathname} onNavigate={onNavigate} />;
}

export function SiteHeader() {
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = () => setMenuOpen(false);

  return (
    <header className="border-border bg-surface border-b">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <Link
          href="/"
          className="text-foreground text-base font-bold tracking-tight"
          onClick={closeMenu}
        >
          CrowdSignal
        </Link>

        <button
          type="button"
          className="border-border rounded-md border px-3 py-1.5 text-sm font-medium sm:hidden"
          aria-expanded={menuOpen}
          aria-controls="primary-nav"
          onClick={() => setMenuOpen((open) => !open)}
        >
          {menuOpen ? "Close menu" : "Menu"}
        </button>

        <nav
          id="primary-nav"
          aria-label="Primary"
          className={`${menuOpen ? "flex" : "hidden"} w-full flex-col gap-2 pb-2 sm:flex sm:w-auto sm:flex-row sm:items-center sm:gap-5 sm:pb-0`}
        >
          <Suspense
            fallback={<NavLinks pathname={null} onNavigate={closeMenu} />}
          >
            <ActiveNavLinks onNavigate={closeMenu} />
          </Suspense>
        </nav>

        <WalletControls />
      </div>
    </header>
  );
}
