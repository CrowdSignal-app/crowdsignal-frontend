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
- Never expose the Supabase service-role key or JWT secret in browser code
  (`NEXT_PUBLIC_`). Browser Supabase calls use `NEXT_PUBLIC_SUPABASE_ANON_KEY` or a
  wallet session JWT obtained via `/api/auth/wallet/verify` (never service_role).
  `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_JWT_SECRET` are allowed in server-only
  `.env.local` (never committed, never `NEXT_PUBLIC_`) and may only be read inside
  `lib/wallet/server/*.ts` (`import "server-only"`).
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

Copy `.env.example` to `.env.local` and fill in public values plus the three
server-only wallet-auth values (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
`SUPABASE_JWT_SECRET` — obtain local values via
`cd ../crowdsignal-backend && supabase status -o env` without printing them).
`NEXT_PUBLIC_ESCROW_CONTRACT_ID` is set to the Milestone 7 Testnet contract
(`CDP5TLT7KDQX74OM2KFPR2DLCP3QK2ASPK6O4P4GZISPGTAOM27YYFF5`). Server-only
funding routes live in `app/api/escrow/funding/*` with server-only chain
verification in `lib/funding/server/*` (all marked `import "server-only"`).
Never commit `.env.local` or any secret.

## Structure

- `proxy.ts` — route guard for `/requests/:id`, `/requests/:id/submit`,
  `/requests/:id/review`, `/receipts/:id`: passes `/requests/new` and demo IDs,
  checks public existence for live UUID detail URLs, rewrites invalid/missing
  IDs to an unmapped path (`/__crowdsignal-404`) with `{ status: 404 }` so both
  HTML and RSC get real HTTP 404 and `not-found.tsx`.
- `app/` — App Router pages, loading/error/not-found boundaries, and
  `app/api/auth/wallet/{challenge,verify}/route.ts` (`POST` only — never export
  `dynamic`/`runtime`/`revalidate` under `cacheComponents: true`).
- `components/` — client and presentational components/forms, `SourceBadge`,
  `LocalRequestDraftCard`, `LocalDraftsPanel`, `WalletProvider` (`useWallet`),
  `WalletControls`, `WalletBanner`, `WalletDashboardPanel`.
- `lib/` — `format.ts` (integer stroops), `metadata.ts` (canonical hash),
  `validation.ts` (client validation), `ids.ts` (demo IDs, UUID regex),
  `types.ts`, `demo-data.ts` (request-time `now`-relative `DEMO DATA` fixtures),
  `supabase.ts` (browser-safe Supabase client + row mapping + wallet-JWT client/
  queries — must **not** import `next/server` or `jsonwebtoken`),
  `server-requests.ts` (server-only `connection()` loaders and `now` computation),
  `local-drafts.ts` (pure draft serialization/parsing + safe storage helpers),
  `wallet/` (`constants.ts`, `errors.ts`, `types.ts`, `state.ts` pure reducer,
  `freighter.ts` lazy `@stellar/varial-sdk` adapter, `flows.ts` pure challenge/
  verify/sign orchestrators, `helpers.ts`; `wallet/server/` contains `server-only`
  Supabase service-role admin client, challenge verify, HS256 JWT sign/verify).
- `hooks/use-storage-value.ts` — `useSyncExternalStore` storage subscription
  (`useStorageValue`, `writeStorageAndNotify`, `removeStorageAndNotify`).
- `tests/` — Vitest unit tests (`frontend.test.ts`, `proxy.test.ts`,
  `sanity.test.ts`, `wallet-*.test.ts`; `TZ=UTC` and `server-only` stub alias in
  `vitest.config.mts`, stub lives in `tests/stubs/server-only.ts`).

## Milestone status

- Milestone 5 (frontend experience): **APPROVED**.
- Milestone 6 (wallet integration): **APPROVED**.
- Milestone 7 (on-chain request funding): implemented, pending gate approval.
  - Deployed Testnet escrow contract
    `CDP5TLT7KDQX74OM2KFPR2DLCP3QK2ASPK6O4P4GZISPGTAOM27YYFF5` and native XLM
    SAC `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`.
  - `lib/funding/` + `/api/escrow/funding/prepare` and `/sync` build canonical
    request envelopes, sign via Freighter, broadcast to Soroban RPC, and mark
    `requests` `OPEN` only after chain `Funded` state + envelope match.
- Milestone 8 (live evidence submission & private review): implemented, pending gate approval.
  - `lib/submissions/` + `POST /api/submissions`, `GET /api/requests/[id]/submissions`,
    `GET /api/submissions/[id]/evidence` with wallet-JWT auth, server-side text
    and image-byte validation, expiry/open/own-request/duplicate checks, and
    rollback on partial failure.
  - Wallet-JWT Supabase client inserts `submissions` and `evidence_files` under
    RLS; service-role-only admin uploads bytes to the private `evidence` bucket
    at `evidence/<submission_uuid>/<random_uuid>.<ext>` and mints 60s signed URLs
    only for RLS-authorized wallets. Photos/GPS never go on-chain.
  - `proxy.ts` protects live UUID `/submit` and `/review` routes; detail, submit,
    and review pages branch between `DEMO DATA` and `LIVE SUPABASE`.
- Milestone 9 (payout, receipt, refund): implemented, pending gate approval.
  - `lib/settlement/` + `/api/escrow/settlement/prepare` and `/sync` verify the
    requester, build and verify canonical `release_reward` / `refund_expired`
    envelopes, sign via Freighter, reconcile chain events and contract state,
    and persist confirmed `payout_tx_hash` / `refund_tx_hash` /
    `selected_submission_id` service-role-only.
  - Payout pays exact reward to the selected submission's contributor;
    `PAID` and `REFUNDED` are mutually exclusive; duplicate payout and refund
    before expiry are rejected; pending attempts sync without a second
    signature.
  - `components/SettlementControls.tsx` wires requester payout on
    `LiveReviewView` and expired refund in `FundingControls`;
    `app/receipts/[id]/page.tsx` and `proxy.ts` serve live settlement receipts
    for public statuses while demo fixtures remain clearly labelled.
  - SDK: `@stellar/varial-sdk@7.0.0` (exact pin) — official SDF package formerly
    named `@stellar/freighter-api` (6.x is deprecated and logs a warning on import).
    Uses the same `FREIGHTER_EXTERNAL_MSG_*` `postMessage` protocol, so it works
    with both Freighter and Varial-branded extensions. Loaded lazily on client
    (`import("@stellar/varial-sdk")` inside `freighter.ts`) — never mocked in app code.
  - Session model: off-chain SEP-53 signed challenge (5-line format identical to
    `crowdsignal-backend/src/wallet-session.ts`), domain from server `Host` header,
    5-min nonce TTL stored in `wallet_auth_challenges` (service-role-only table),
    wrong-network check (`403`) before DB lookup, failed sig/domain/expiry checks
    do **not** consume the nonce (anti-griefing + user retry), atomic consume
    (`UPDATE … WHERE consumed_at IS NULL` checked row count → `409` on replay/race),
    HS256 JWT (`aud: authenticated`, `role: authenticated`, `sub = wallet_address`,
    15-min TTL) kept **in memory only**.
  - RLS: wallet JWT used with `global.headers.Authorization` in
    `createWalletSupabaseClient`; `current_wallet_address()` unlocks wallet-owned
    `DRAFT` `requests` and own/related `submissions` per RLS. Wallet list components
    are keyed by `session.token` so token rotation remounts cleanly.
  - Session clearing: token is immediately discarded on disconnect, account change,
    non-Testnet network (checked by `networkPassphrase`, not Freighter's `network`
    label — custom RPC names vary), and token expiry (`setTimeout` + `SYNC_WALLET`
    checks). Signature cancellation leaves wallet `connected` with `session: none`.
  - `signTransaction` in `WalletAdapter` verifies live Testnet passphrase +
    active address first and returns signed XDR (never broadcasts itself). M7
    funding UI (`components/FundingControls.tsx` on `/requests/new` review and
    `/dashboard` wallet rows) uses it with `lib/funding/client.ts` →
    `/api/escrow/funding/prepare` + `/api/escrow/funding/sync` (server-only store
    and chain verification in `lib/funding/server/*`; rows become `OPEN` with
    `funding_tx_hash` only after chain `Funded` state and a verified confirmed
    `create_request` envelope match). Submission persistence & private evidence
    storage are handled in M8 (`lib/submissions/`); payout/refund (M9) is not
    yet in scope.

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
