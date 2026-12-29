import Link from "next/link";
import { Suspense } from "react";
import { RequestCard } from "@/components/RequestCard";
import { SourceBadge } from "@/components/SourceBadge";
import { LoadingState } from "@/components/StatePanels";
import { loadDemoRequestsWithNow, loadLiveFeed } from "@/lib/server-requests";

async function LandingPreviewSection() {
  const [{ liveConfigured, liveRequests }, { requests }] = await Promise.all([
    loadLiveFeed(2),
    loadDemoRequestsWithNow(),
  ]);

  const hasLive = liveRequests.length > 0;
  return (
    <section aria-labelledby="preview">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="preview" className="text-foreground text-xl font-semibold">
          Public request preview
        </h2>
        <SourceBadge kind={hasLive ? "live" : "demo"} />
      </div>
      <p className="text-muted mt-1 text-xs">
        {hasLive
          ? "Showing live public rows from Supabase. Switch to the requests page to see both live rows and DEMO DATA fixtures."
          : liveConfigured
            ? "Supabase currently has no public request rows, so showing DEMO DATA fixtures below."
            : "Supabase public connection is not configured, so showing DEMO DATA fixtures below."}
      </p>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {(hasLive ? liveRequests.slice(0, 2) : requests.slice(0, 2)).map(
          (request) => (
            <RequestCard key={request.id} request={request} />
          ),
        )}
      </div>
      <Link
        href="/requests"
        className="text-accent mt-4 inline-block text-sm font-semibold hover:underline"
      >
        View all requests →
      </Link>
    </section>
  );
}

const STEPS = [
  {
    title: "1. Ask",
    body: "A requester posts a specific local question, a reward in XLM, a place, and an expiry. The reward is held by a Soroban escrow contract — not by an operator.",
  },
  {
    title: "2. Observe",
    body: "Contributors answer with an explanation and optional photo or voluntarily shared location. Evidence stays off-chain and access-controlled.",
  },
  {
    title: "3. Settle",
    body: "The requester selects one submission; the contract releases the exact reward. If nobody is selected before expiry, the requester can reclaim the escrow.",
  },
];

export default function LandingPage() {
  return (
    <div className="space-y-12">
      <section className="border-border bg-surface rounded-2xl border p-6 sm:p-10">
        <p className="text-accent text-xs font-semibold tracking-widest uppercase">
          Civic micro-signals · Stellar Testnet
        </p>
        <h1 className="text-foreground mt-3 max-w-3xl text-3xl font-bold tracking-tight sm:text-4xl">
          Pay for a timely local answer, backed by real evidence.
        </h1>
        <p className="text-muted mt-4 max-w-2xl text-base">
          CrowdSignal connects people who need to know something right now — is
          a shop open, is a road passable, is a counter serving — with nearby
          people who can check. Rewards are held and released by a transparent
          smart contract on Stellar Testnet.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Link
            href="/requests"
            className="bg-accent hover:bg-accent-strong rounded-md px-4 py-2.5 text-sm font-semibold text-white"
          >
            Browse requests
          </Link>
          <Link
            href="/requests/new"
            className="border-border text-foreground hover:bg-background rounded-md border px-4 py-2.5 text-sm font-semibold"
          >
            Create a request
          </Link>
          <Link
            href="/dashboard"
            className="border-border text-foreground hover:bg-background rounded-md border px-4 py-2.5 text-sm font-medium"
          >
            Connect wallet
          </Link>
        </div>
        <p className="text-muted mt-3 text-xs">
          Public Supabase rows are labelled LIVE SUPABASE, preview fixtures are
          labelled DEMO DATA, and your own form drafts on this device are
          labelled LOCAL BROWSER DRAFT. Connect and verify a Stellar Testnet
          wallet from the header to sign in. Request creation and escrow funding
          on Stellar Testnet (Milestone 7) are live via Create request once your
          wallet is verified; evidence submission persistence (Milestone 8),
          requester-authorized payout and expired refunds (Milestone 9) are live
          on real funded requests.
        </p>
      </section>

      <section aria-labelledby="how-it-works">
        <h2 id="how-it-works" className="text-foreground text-xl font-semibold">
          How it works
        </h2>
        <div className="mt-4 grid gap-4 md:grid-cols-3">
          {STEPS.map((step) => (
            <div
              key={step.title}
              className="border-border bg-surface rounded-xl border p-5"
            >
              <h3 className="text-foreground text-base font-semibold">
                {step.title}
              </h3>
              <p className="text-muted mt-2 text-sm">{step.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="roles">
        <h2 id="roles" className="text-foreground text-xl font-semibold">
          Two roles, clear boundaries
        </h2>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div className="border-border bg-surface rounded-xl border p-5">
            <h3 className="text-foreground text-base font-semibold">
              Requester
            </h3>
            <p className="text-muted mt-2 text-sm">
              Funds an escrow, reviews submitted evidence, and approves one
              contributor. You cannot fabricate a payout or change chain state
              from the browser.
            </p>
            <Link
              href="/requests/new"
              className="text-accent mt-3 inline-block text-sm font-semibold hover:underline"
            >
              Create a request →
            </Link>
          </div>
          <div className="border-border bg-surface rounded-xl border p-5">
            <h3 className="text-foreground text-base font-semibold">
              Contributor
            </h3>
            <p className="text-muted mt-2 text-sm">
              Answers an open request with a short explanation and optional
              photo or shared location. Text-only answers are always possible; a
              photo or pin is not treated as proof of authenticity.
            </p>
            <Link
              href="/requests"
              className="text-accent mt-3 inline-block text-sm font-semibold hover:underline"
            >
              See open requests →
            </Link>
          </div>
        </div>
      </section>

      <Suspense fallback={<LoadingState label="Loading request preview…" />}>
        <LandingPreviewSection />
      </Suspense>

      <section aria-labelledby="links" className="border-border border-t pt-6">
        <h2 id="links" className="text-foreground text-sm font-semibold">
          Documentation
        </h2>
        <div className="text-accent mt-2 flex flex-wrap gap-5 text-sm">
          <a
            href="https://github.com/CrowdSignal-app"
            className="hover:text-foreground underline"
          >
            GitHub organization
          </a>
          <Link href="/dashboard" className="hover:text-foreground underline">
            Dashboard preview
          </Link>
        </div>
      </section>
    </div>
  );
}
