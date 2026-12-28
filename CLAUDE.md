# CrowdSignal — Frontend

Next.js (App Router) frontend for CrowdSignal: paid, evidence-backed
local information requests settled through a Soroban escrow contract on
Stellar Testnet.

## Read first

- `../crowdsignal-docs/docs/ARCHITECTURE.md` — system architecture.
- `../crowdsignal-docs/docs/TECHNICAL_DECISIONS.md` — decisions and open items.
- Product spec: `CrowdSignal_Product_Spec_and_Claude_Code_Playbook.md` in the workspace root.

## Ground rules (from the spec)

- Never fake a wallet connection, transaction, hash, contract ID, or payment.
- Never collect or store a wallet secret seed.
- Never expose the Supabase service-role key in browser code (`NEXT_PUBLIC_`).
  Frontend uses `NEXT_PUBLIC_SUPABASE_ANON_KEY` only.
- Never put full text, photos, exact contributor coordinates, or personal
  information on-chain.
- Always distinguish and label the three data origins:
  `LIVE SUPABASE` (public `requests` rows via RLS with anon key), `DEMO DATA`
  (seeded fixtures, `demo-*` IDs, chain/hash/contract fields `null`), and
  `LOCAL BROWSER DRAFT` (device-only drafts/preview selections in
  localStorage/sessionStorage/IndexedDB, never DB rows).
- Never use floating-point for money — integer stroops (`bigint`/safe integer)
  only.
- Do not create dead pages or nonfunctional buttons.

## Commands

```bash
npm install
npm run dev          # dev server
npm run build        # production build
npm run lint         # eslint
npm run typecheck    # tsc --noEmit
npm test             # vitest
npm run format       # prettier --write
npm run format:check # prettier --check
```

## Environment

Copy `.env.example` to `.env.local` and fill in local public values.
`NEXT_PUBLIC_ESCROW_CONTRACT_ID` stays blank until Milestone 7.
Never commit `.env.local` or any secret.

## Structure

- `proxy.ts` — route guard for `/requests/:id`, `/requests/:id/submit`,
  `/requests/:id/review`, `/receipts/:id`: passes `/requests/new` and demo IDs,
  checks public existence for live UUID detail URLs, rewrites invalid/missing
  IDs to an unmapped path (`/__crowdsignal-404`) with `{ status: 404 }` so both
  HTML and RSC get real HTTP 404 and `not-found.tsx`.
- `app/` — App Router pages, loading/error/not-found boundaries.
- `components/` — client and presentational components/forms, `SourceBadge`,
  `LocalRequestDraftCard`, `LocalDraftsPanel`.
- `lib/` — `format.ts` (integer stroops), `metadata.ts` (canonical hash),
  `validation.ts` (client validation), `ids.ts` (demo IDs, UUID regex),
  `types.ts`, `demo-data.ts` (request-time `now`-relative `DEMO DATA` fixtures),
  `supabase.ts` (public anon Supabase client + row mapping — browser-safe, must
  **not** import `next/server`), `server-requests.ts` (server-only `connection()`
  loaders and `now` computation), `local-drafts.ts` (pure draft serialization/
  parsing + safe localStorage/IndexedDB helpers).
- `hooks/use-storage-value.ts` — `useSyncExternalStore` storage subscription
  (`useStorageValue`, `writeStorageAndNotify`, `removeStorageAndNotify`).
- `tests/` — Vitest unit tests (`frontend.test.ts`, `proxy.test.ts`,
  `sanity.test.ts`; `TZ=UTC` set in `vitest.config.mts`).

## Milestone status

- Milestone 2 baseline: `59cdf28`.
- Milestone 5 (frontend experience): implemented, pending gate approval. Includes
  public read-only `LIVE SUPABASE` integration and local draft persistence. Not in
  M5 scope: Freighter wallet connection / wallet-auth sessions (M6), live DB
  writes & private evidence persistence (M8, wallet-authenticated per RLS),
  escrow deployment & funding (M7), on-chain payout (M9).

## Conventions / gotchas

- Next.js 16 with `cacheComponents: true` and `partialPrefetching: true`:
  `usePathname()` (client hooks) must sit inside `<Suspense>` (see `SiteHeader`).
  Dynamic pages use `generateStaticParams` with `DEMO_REQUEST_IDS`,
  `export const instant = false`, `<Suspense>` around dynamic loaders, and
  `await params` inside async child components (do not unwrap `params` in the
  page body without Suspense).
- Do not rely on `notFound()` in request-time dynamic pages for the HTTP status:
  under Cache Components it can stream the not-found boundary with HTTP 200.
  Route-level `proxy.ts` rewrites invalid IDs to `new URL("/__crowdsignal-404",
request.url)` with `{ status: 404 }` (rewriting directly to `/_not-found` gives
  200 on RSC requests because `/_not-found` is its own prerendered route).
  Keep `notFound()` inside pages as defence in depth. The string `"new"` on
  `/requests` must always bypass ID checks so `/requests/new` never 404s.
- React Compiler ESLint rules (`react-hooks/set-state-in-effect`,
  `react-hooks/purity`, `react-hooks/refs`) are errors here:
  - Read browser storage with `useStorageValue` (`useSyncExternalStore`,
    server snapshot `null` / `"[]"`), never `setState` synchronously in `useEffect`.
  - Never call `Date.now()` / `new Date()` in component render bodies — compute
    timestamps inside event handlers, async callbacks, or non-component helpers
    in `lib/server-requests.ts` (`loadDemoRequestsWithNow`, etc.).
  - Async `.then(...)` callbacks after a Promise (e.g. IndexedDB photo restore)
    are fine for setting state.
- Canonical metadata hash must stay byte-identical with
  `crowdsignal-backend/src/metadata.ts`: domain `crowdsignal.metadata.v1` + `0x00`
  - version `0x01`, 5 NFC length-prefixed strings, 4 optional presence flags in
    order (`location_description`, `latitude/longitude` pair, `radius_meters`,
    `evidence_guidance`); lat/lng both present or both absent (lat [-90, 90], lon
    [-180, 180]) as separate i64 LE microdegrees; reward i128 LE; expiry u64 LE.
    Do not import across sibling repo directories in committed code.
