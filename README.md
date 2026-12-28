# CrowdSignal — Frontend

Next.js (App Router) + TypeScript + Tailwind frontend for **CrowdSignal**:
pay for timely, evidence-backed local information, with rewards held and
released through a Soroban escrow contract on **Stellar Testnet**.

> **Status:** Milestone 5 frontend experience built (pending milestone gate approval).
> All non-chain data comes from in-code fixtures labelled **DEMO DATA**.
> Wallet connection (M6), escrow funding (M7), persisted submissions (M8), and
> on-chain payout (M9) are **not** wired up yet — controls that would perform
> those actions are disabled and labelled with the milestone they arrive in.

## Prerequisites

- Node.js 20+ (tested on v25.8.1)
- npm 10+
- A Stellar Testnet wallet (Freighter) for later milestones

## Setup

```bash
npm install
cp .env.example .env.local   # fill in real values locally
```

## Commands

| Command                | Purpose                                      |
| ---------------------- | -------------------------------------------- |
| `npm run dev`          | Start the dev server (http://localhost:3000) |
| `npm run build`        | Production build                             |
| `npm run start`        | Serve the production build                   |
| `npm run lint`         | ESLint                                       |
| `npm run typecheck`    | TypeScript strict type-check                 |
| `npm test`             | Unit tests (Vitest)                          |
| `npm run format`       | Prettier write                               |
| `npm run format:check` | Prettier check                               |

## Milestone 5 routes for manual testing

| Route                                      | What to check                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                                        | Landing page, how-it-works, links to feed/create; wallet button disabled.                                                                                                                                                                                                                                                                                                                                                          |
| `/requests`                                | Search/category/status/reward filters, sort, empty state, clear filters.                                                                                                                                                                                                                                                                                                                                                           |
| `/requests/[id]`                           | Detail page using a demo ID from `/requests` (e.g. via card link); status-appropriate action links, DEMO DATA labels.                                                                                                                                                                                                                                                                                                              |
| `/requests/new`                            | Create form validation (XLM stroops, 30-day expiry, lat/lng pairing, optional geolocation), review preview, disabled fund step.                                                                                                                                                                                                                                                                                                    |
| `/requests/[id]/submit`                    | Evidence form: text-only allowed, optional file checked by MIME/extension/size/signature, optional geolocation with Remove location, review preview.                                                                                                                                                                                                                                                                               |
| `/requests/[id]/review`                    | Evidence review list, selectable radio preview, payout confirmation preview with disabled on-chain button.                                                                                                                                                                                                                                                                                                                         |
| `/dashboard`                               | Demo requests/contributions tabs and honest unconnected-wallet panels.                                                                                                                                                                                                                                                                                                                                                             |
| `/receipts/[id]`                           | Receipt preview clearly marked non-final DEMO DATA, copy button, disabled refund action.                                                                                                                                                                                                                                                                                                                                           |
| Non-existent path (e.g. `/nope`)           | Returns HTTP 404 with `not-found.tsx` UI and link back to feed.                                                                                                                                                                                                                                                                                                                                                                    |
| Unknown dynamic ID (e.g. `/requests/nope`) | Calls `notFound()` and renders `app/not-found.tsx` with `<meta name="robots" content="noindex">`. With Next 16 Cache Components, request-time dynamic URLs are served from the `◐` partial-prerender app shell, so the HTTP status stays `200` while Next streams the not-found boundary (`NEXT_HTTP_ERROR_FALLBACK;404`) for React to render on load. Known demo IDs are prerendered statically (`○`) via `generateStaticParams`. |

Notes:

- `next.config.ts` enables `cacheComponents` and `partialPrefetching`. Client
  hooks such as `usePathname` and dynamic `params` are wrapped in `<Suspense>`.
- Metadata canonicalization (`lib/metadata.ts`) must stay byte-identical to
  `crowdsignal-backend/src/metadata.ts` (`crowdsignal.metadata.v1`, 4 optional
  presence flags, lat/lng encoded together in i64 microdegrees, reward in i128 LE,
  expiry in u64 LE). Tests include shared known-answer SHA-256 vectors.
- `npm test` sets `TZ=UTC` via `vitest.config.mts` so expiry tests are
  deterministic across developer timezones.

## Related repositories

- [`crowdsignal-contracts`](https://github.com/CrowdSignal-app/crowdsignal-contracts) — Soroban escrow contract
- [`crowdsignal-backend`](https://github.com/CrowdSignal-app/crowdsignal-backend) — Supabase migrations, schema, RLS
- [`crowdsignal-docs`](https://github.com/CrowdSignal-app/crowdsignal-docs) — architecture, decisions, security, test plan

## Notes

- Stellar **Testnet** only. Testnet XLM has no real-world value.
- No secrets are committed; `.env.local` is gitignored.
