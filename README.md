# CrowdSignal — Frontend

Next.js (App Router) + TypeScript + Tailwind frontend for **CrowdSignal**:
pay for timely, evidence-backed local information, with rewards held and
released through a Soroban escrow contract on **Stellar Testnet**.

> **Status:** Milestone 5 frontend experience built (pending milestone gate approval).
> The UI uses three strictly separated data origins, each visibly labelled:
> **`LIVE SUPABASE`** (public `requests` rows read through Supabase RLS with the
> anon key only), **`DEMO DATA`** (in-code fixtures with no invented chain fields),
> and **`LOCAL BROWSER DRAFT`** (your own form drafts and preview selections saved
> in this browser). Wallet connection (M6), live DB writes (M6/M8), private
> evidence persistence (M8), escrow deployment/funding (M7), and on-chain payout
> (M9) are **not** wired up yet — controls for those actions are disabled and
> labelled with the milestone they arrive in.

## Prerequisites

- Node.js 20+ (tested on v25.8.1)
- npm 10+
- Local Supabase running from `../crowdsignal-backend` (for `LIVE SUPABASE` rows;
  the app still renders `DEMO DATA` and `LOCAL BROWSER DRAFT` if Supabase is
  unreachable or unconfigured)
- A Stellar Testnet wallet (Freighter) for later milestones

## Setup

```bash
npm install
cp .env.example .env.local   # fill in local public values; .env.local is gitignored
```

Only browser-safe public variables belong in `.env.local`:

| Variable                         | Purpose                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------ |
| `NEXT_PUBLIC_SUPABASE_URL`       | Local Supabase API URL (`http://127.0.0.1:54421` by default in `crowdsignal-backend`)      |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY`  | Public anon key — used for RLS-protected public reads; never put the service-role key here |
| `NEXT_PUBLIC_STELLAR_NETWORK`    | `TESTNET`                                                                                  |
| `NEXT_PUBLIC_SOROBAN_RPC_URL`    | Testnet Soroban RPC URL                                                                    |
| `NEXT_PUBLIC_HORIZON_URL`        | Testnet Horizon URL                                                                        |
| `NEXT_PUBLIC_ESCROW_CONTRACT_ID` | Leave blank until Milestone 7 deployment                                                   |
| `NEXT_PUBLIC_NATIVE_XLM_SAC`     | Native XLM Stellar Asset Contract ID on Testnet                                            |

`SUPABASE_SERVICE_ROLE_KEY` belongs **only** in `crowdsignal-backend` and must never
be placed in this repository or prefixed with `NEXT_PUBLIC_`.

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

## Three data origins and labels

- **`LIVE SUPABASE`** — Public `requests` rows (`status` in `OPEN`, `EXPIRED`,
  `PAID`, `REFUNDED`) read via Supabase JS with the anon key (`lib/supabase.ts`).
  Queries run on the server (`lib/server-requests.ts` uses `await connection()`
  and `cache: "no-store"`) and the feed also has a browser "Refresh live rows"
  button. Live rows show their real DB fields; `contract_id`, chain hashes, and
  tx hashes are rendered as "not set" when `NULL` and never invented. Live UUID
  detail pages do not link to demo `/submit`, `/review`, or `/receipts` routes
  (private evidence reads require a wallet-authenticated session per RLS — M6/M8).
- **`DEMO DATA`** — Seeded fixtures (`lib/demo-data.ts`) with IDs starting with
  `demo-`. Timestamps are computed relative to request time so relative ages and
  open/expired states stay realistic. `chain_request_id`, `metadata_hash`,
  `contract_id`, and tx hashes are `null` on demo fixtures.
- **`LOCAL BROWSER DRAFT`** — Local persistence stored only on your device and
  never sent to Supabase or Stellar:
  - Create request form → `localStorage` key
    `crowdsignal.local-draft.v1.create-request`
  - Evidence submission form → `localStorage` key
    `crowdsignal.local-draft.v1.submission.<requestId>` (request-bound), with the
    optional photo `Blob` saved in IndexedDB (`crowdsignal-local-drafts-v1`,
    store `draft-photos`). Location coordinates are stored only if you explicitly
    share location; otherwise lat/lng/capture time stay `null`. Restored photos
    are re-validated by MIME, extension, size, and signature on load.
  - Review preview selection → `localStorage` key
    `crowdsignal.local-draft.v1.review-selection.<requestId>`
  - Feed filters and dashboard tab → `sessionStorage` keys
    `crowdsignal.local-draft.v1.feed-filters` and
    `crowdsignal.local-draft.v1.dashboard-tab`

  Drafts survive page refreshes, are never treated as DB rows (they appear in
  dedicated `LOCAL BROWSER DRAFT` panels on `/dashboard` and demo detail pages,
  and resume on the form routes themselves), and can be discarded from the UI.

## 404 and routing rules (`proxy.ts`)

`proxy.ts` enforces route-level 404s with a true HTTP **404** status on both HTML
document and RSC requests, while keeping the browser URL unchanged:

- Static `/requests/new` and all four known demo IDs (on detail, `/submit`,
  `/review`, and `/receipts/[id]`) pass through without network calls.
- Live UUIDs on `/requests/<uuid>` (detail only) are checked against public
  RLS-visible rows in Supabase (4s timeout). Confirmed missing or non-public rows
  (e.g. `DRAFT` rows invisible to anon) are rewritten to `/_not-found` via an
  internal unmapped path (`/__crowdsignal-404`) with status `404` so Next's native
  `not-found.tsx` renders with a real 404 status. Transient Supabase/network
  errors pass through so the page's `error.tsx` boundary handles them honestly
  instead of reporting a false 404.
- Unknown slugs, non-UUID IDs, non-demo IDs on `/submit` or `/review`, non-demo
  receipt IDs, and malformed percent-encoded IDs rewrite to `/_not-found` (status 404) without querying Supabase.
- Pages also call `notFound()` as defence in depth; `app/not-found.tsx` renders
  `<h1>Page not found</h1>`.

## Milestone 5 routes for manual testing

| Route                                      | What to check                                                                                                                                                                                                                              |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/`                                        | Landing page, how-it-works, live or demo preview cards, links to feed/create; wallet button disabled.                                                                                                                                      |
| `/requests`                                | Separate `Live Supabase` and `DEMO DATA` sections, source/status/category/reward/search filters, sort, empty state, clear filters, browser "Refresh live rows" button, filter persistence across reload.                                   |
| `/requests/[id]`                           | Demo IDs show `DEMO DATA` and local draft card; live UUIDs show `LIVE SUPABASE` with real DB fields and honest private-evidence RLS note.                                                                                                  |
| `/requests/new`                            | HTTP 200, create form validation (XLM stroops, 30-day expiry, lat/lng pairing, optional geolocation), `LOCAL BROWSER DRAFT` autosave + Discard, review preview, disabled fund step.                                                        |
| `/requests/[id]/submit`                    | Demo IDs only (others 404). Text-only allowed, optional file checked by MIME/extension/size/signature, IndexedDB photo persistence across reload, optional geolocation with Remove location, local draft autosave/discard, review preview. |
| `/requests/[id]/review`                    | Demo IDs only (others 404). Evidence review list, persisted radio selection, payout confirmation preview with disabled on-chain button.                                                                                                    |
| `/dashboard`                               | `sessionStorage`-persisted tabs, `LocalDraftsPanel` listing and resuming/discarding browser drafts, demo request/contribution panels, honest unconnected-wallet copy.                                                                      |
| `/receipts/[id]`                           | Demo IDs only. Receipt preview marked `DEMO DATA` non-final, copy button, disabled refund action.                                                                                                                                          |
| Non-existent path (e.g. `/nope`)           | Returns HTTP 404 with `not-found.tsx` UI.                                                                                                                                                                                                  |
| Unknown dynamic ID (e.g. `/requests/nope`) | Returns HTTP **404** with `<h1>Page not found</h1>` in SSR HTML (and `404` on RSC requests) via `proxy.ts` + `notFound()` defence in depth. Nonexistent or non-public UUIDs also return HTTP 404.                                          |

Notes:

- `next.config.ts` enables `cacheComponents` and `partialPrefetching`.
  Request-time dynamic pages (`[id]` detail, `/requests` feed, `/dashboard`,
  `/receipts/[id]`) render inside `<Suspense>` and read time/data via
  `connection()` in `lib/server-requests.ts` so `now`-relative demo dates and
  uncached live rows are computed at request time (routes build as `◐` partial
  prerender or `○` static).
- Metadata canonicalization (`lib/metadata.ts`) must stay byte-identical to
  `crowdsignal-backend/src/metadata.ts` (`crowdsignal.metadata.v1`, 4 optional
  presence flags, lat/lng as separate i64 LE microdegrees, reward in i128 LE,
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
