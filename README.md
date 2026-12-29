# CrowdSignal — Frontend

Next.js (App Router) + TypeScript + Tailwind frontend for **CrowdSignal**:
pay for timely, evidence-backed local information, with rewards held and
released through a Soroban escrow contract on **Stellar Testnet**.

> **Status:** Milestone 9 payout, receipt, and refund implemented (pending milestone gate approval; Milestone 7 approved).
> Wallet connect/disconnect, Testnet enforcement, SEP-53 challenge verification,
> short-lived wallet-auth Supabase JWT sessions (in-memory only), RLS-scoped
> wallet request/submission reads, and live evidence submission/private photo
> review are live. Testnet escrow contract
> `CDP5TLT7KDQX74OM2KFPR2DLCP3QK2ASPK6O4P4GZISPGTAOM27YYFF5` is deployed and
> initialized; request creation & funding persists to Supabase via
> server-verified `service_role` routes and marks a request `OPEN` only after
> on-chain confirmation with matching `create_request` envelope parameters.
> Public UI still uses three visibly labelled data origins: **`LIVE SUPABASE`**,
> **`DEMO DATA`**, and **`LOCAL BROWSER DRAFT`**. Requester-authorized on-chain
> payout, expired refunds, and confirmed settlement receipts are live on real
> funded requests; demo fixtures never authorize real transactions.

## Prerequisites

- Node.js 20+ (tested on v25.8.1)
- npm 10+
- Local Supabase running from `../crowdsignal-backend` (for `LIVE SUPABASE` rows;
  the app still renders `DEMO DATA` and `LOCAL BROWSER DRAFT` if Supabase is
  unreachable or unconfigured)
- [Freighter](https://www.freighter.app/) (rebranding to Varial by Stellar
  Development Foundation) Chrome extension for real wallet connection, switched
  to **Testnet**

## Setup

```bash
npm install
cp .env.example .env.local   # fill in values below; .env.local is gitignored (chmod 600)
cd ../crowdsignal-backend && supabase status -o env   # source of local API URL, keys, JWT_SECRET
```

Environment variables:

| Variable                         | Exposure     | Purpose                                                                                                                                                                      |
| -------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`       | Browser-safe | Local Supabase API URL (`http://127.0.0.1:54421` in `crowdsignal-backend`)                                                                                                   |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY`  | Browser-safe | Public anon key — used for public RLS reads; never put the service-role key here                                                                                             |
| `NEXT_PUBLIC_STELLAR_NETWORK`    | Browser-safe | `TESTNET`                                                                                                                                                                    |
| `NEXT_PUBLIC_SOROBAN_RPC_URL`    | Browser-safe | Testnet Soroban RPC URL                                                                                                                                                      |
| `NEXT_PUBLIC_HORIZON_URL`        | Browser-safe | Testnet Horizon URL                                                                                                                                                          |
| `NEXT_PUBLIC_ESCROW_CONTRACT_ID` | Browser-safe | Deployed Testnet escrow contract ID (`CDP5TLT7KDQX74OM2KFPR2DLCP3QK2ASPK6O4P4GZISPGTAOM27YYFF5` in M7)                                                                       |
| `NEXT_PUBLIC_NATIVE_XLM_SAC`     | Browser-safe | Native XLM Stellar Asset Contract ID on Testnet                                                                                                                              |
| `SUPABASE_URL`                   | **Server**   | Supabase URL for server-only admin client (defaults to `NEXT_PUBLIC_SUPABASE_URL` if omitted)                                                                                |
| `SUPABASE_SERVICE_ROLE_KEY`      | **Server**   | `wallet_auth_challenges` writes, server-verified escrow funding/chain-confirmed `requests` + `chain_transactions` updates, and private `evidence` bucket uploads/signed URLs |
| `SUPABASE_JWT_SECRET`            | **Server**   | Local Supabase `JWT_SECRET` — signs 15-minute HS256 wallet JWTs that PostgREST `current_wallet_address()` verifies                                                           |

Server-only keys are read exclusively inside `server-only` modules
(`lib/wallet/server/*.ts`, `lib/funding/server/*.ts`, `lib/submissions/server/*.ts`)
by Route Handlers. They are **never** prefixed with `NEXT_PUBLIC_`, never
returned in API responses, and never bundled into client JS. Never commit `.env.local`.

## Milestone 6 wallet auth & security model

- **Wallet SDK:** `@stellar/varial-sdk` (`7.0.0`, exact pin) — Stellar Development
  Foundation's official successor to `@stellar/freighter-api` (`6.x` logs a
  deprecation warning). The extension store listing and wallet package are moving
  from "Freighter" to "Varial"; `@stellar/varial-sdk` speaks the same
  `FREIGHTER_EXTERNAL_MSG_*` `window.postMessage` bridge, so it works with **both**
  Freighter and Varial-branded extensions. It is loaded lazily on the client and
  the UI truthfully reports `Freighter not detected` with install/docs links when
  the extension is absent — no mock wallet exists in app code.
- **Off-chain challenge signature (0 XLM, no tx broadcast):**
  1. `POST /api/auth/wallet/challenge` `{ wallet_address }` validates a checksummed
     `G…` key, derives the domain from the request `Host` header (never from the
     body), and stores a single-use nonce in `wallet_auth_challenges` (5-minute TTL).
  2. Freighter signs the SEP-53 message:
     `CrowdSignal wallet ownership challenge` / `Domain:` / `Wallet:` / `Nonce:` /
     `Expires at:` (identical 5-line format to `crowdsignal-backend` M4).
  3. `POST /api/auth/wallet/verify` checks `network_passphrase` is Testnet **before**
     any DB lookup (`403 wrong_network` without consuming the nonce), checks
     domain/wallet/expiry/signature (401 on failure, challenge **not** consumed so
     an attacker cannot burn another user's nonce or a user can retry), then
     **atomically consumes** the nonce via `UPDATE … WHERE consumed_at IS NULL`
     (concurrent replays lose the race with `409 challenge_already_used`) and signs
     an HS256 JWT (`iss: crowdsignal-wallet-auth`, `aud: authenticated`,
     `role: authenticated`, `sub = wallet_address = wallet_address claim`, 15-min TTL).
- **RLS sessions:** the JWT is kept **in memory in React state only** (never
  localStorage/sessionStorage), verified client-side via
  `rpc("current_wallet_address")` before acceptance, and attached to a dedicated
  Supabase client (`Authorization: Bearer <jwt>`). PostgREST then resolves
  `current_wallet_address()` to that wallet, so RLS returns only public rows plus
  that wallet's own `DRAFT` `requests` (`fetchWalletRequests`) and visible
  `submissions` (`fetchWalletSubmissions`). Wallet requests/submissions panels on
  `/dashboard` mount keyed by the JWT and show `LIVE SUPABASE` data only while the
  session is `verified` on Testnet for the matching wallet address.
- **Session invalidation & edge cases:**
  - Account switch or network change away from Testnet (`WatchWalletChanges` poll
    every 2s, window focus, visibilitychange, manual re-check) immediately drops
    the token from memory and surfaces a clear notice / Mainnet warning banner.
  - Declining signature in Freighter (`user_rejected`) leaves the wallet
    **connected** with no session token, a non-alarmist cancellation notice, and a
    working **Verify wallet** button for retry.
  - Non-interactive SDK calls have a 6s guard (the SDK itself times out
    `isConnected`/`getAddress` after 2s when no extension responds); interactive
    signing prompts have a 5-minute guard.
  - `Disconnect` always clears local state immediately. Modern extension versions
    honour `DISCONNECT` to remove this dApp's origin from allowed sites; legacy
    Freighter ignores `DISCONNECT` (SDK 2s timeout). The UI distinguishes both:
    when not confirmed by the extension it states that local session state was
    cleared and shows how to disconnect site access in the extension's settings.
  - `signTransaction` re-checks live network passphrase is Testnet and active
    account matches before calling Freighter; returns signed XDR only. Funding
    UI (`/requests/new` review step and `/dashboard` wallet request cards) signs
    via this adapter, broadcasts to Soroban RPC, and reconciles via
    `/api/escrow/funding/sync` (retry/reload reuses `request_id` and never builds
    a second funding tx once escrow is funded). Payout/refund UI stays disabled
    until M9.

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
  detail pages link to `/submit` and `/review` for live evidence flows;
  `/receipts/[id]` remains demo-only until M9. Private evidence reads require a
  wallet-authenticated session per RLS.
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
- Live UUIDs on `/requests/<uuid>`, `/requests/<uuid>/submit`, and
  `/requests/<uuid>/review` are checked against public RLS-visible rows in
  Supabase (4s timeout). Confirmed missing or non-public rows (e.g. `DRAFT` rows
  invisible to anon) are rewritten to `/_not-found` via an internal unmapped path
  (`/__crowdsignal-404`) with status `404` so Next's native `not-found.tsx`
  renders with a real 404 status. Transient Supabase/network errors pass through
  so the page's `error.tsx` boundary handles them honestly instead of reporting a
  false 404.
- Unknown slugs, non-UUID IDs, non-demo receipt IDs, and malformed
  percent-encoded IDs rewrite to `/_not-found` (status 404) without querying
  Supabase.
- Pages also call `notFound()` as defence in depth; `app/not-found.tsx` renders
  `<h1>Page not found</h1>`.

## Manual testing checklist (M5 + M6)

### M6 wallet checks (requires Freighter/Varial extension on Stellar Testnet)

1. Without extension installed (or in a profile without it): header shows
   `Freighter not detected` + `Install Freighter` external link — never a fake address.
2. Connect on Testnet → approval popup in extension → header shows `Testnet`,
   shortened `G…` address with copy button, and automatically requests a challenge
   signature (or click `Verify wallet`). After signing, `Signed in` badge appears.
3. Open `/dashboard` → `Wallet session` card shows active key, Testnet, session
   expiry (UTC), and your Supabase requests/submissions via RLS (`DRAFT` rows you
   own appear here, never on the public `/requests` feed for anon).
4. Cancel a signature popup during verify → wallet stays connected, no `Signed in`
   badge, cancellation notice with a working `Verify wallet` button; retry succeeds.
5. Switch wallet network to Mainnet/Public in the extension → Mainnet warning banner
   appears, `Signed in` badge disappears, `Verify wallet` and signing are blocked.
   Switch back to Testnet → banner clears; click `Verify wallet` to start a new session.
6. Switch accounts in the extension → wallet address updates and old session is
   dropped immediately (no cross-wallet cached rows).
7. Click `Disconnect` → local session cleared immediately and notice explains
   whether the extension confirmed site-level disconnect. Two-wallet isolation:
   wallet B never sees wallet A's private `DRAFT` rows (verified via RLS).

### M8 live evidence checks (requires a verified Testnet wallet session)

1. On a live `OPEN` request (`LIVE SUPABASE`), click **Submit evidence**; verify
   wallet session (15-min JWT kept in memory only). Text-only submissions persist
   to `submissions` with server-generated `submitted_at` and `status = SUBMITTED`.
2. Add an optional JPEG/PNG/WebP photo (<= 5 MB, signature checked client and
   server). It is uploaded to the private `evidence` bucket at
   `evidence/<submission_uuid>/<random_uuid>.<ext>`; the browser never receives a
   public URL. Short-lived signed URLs (60s) are minted server-side only for
   RLS-authorized wallets.
3. Duplicate submissions from the same wallet, submissions by the requester, or
   submissions to expired/closed requests are rejected by both the service and
   Postgres RLS. Rejected photos do not leave orphan submissions or storage
   objects.
4. As the requester, open `/requests/<uuid>/review` after verifying your wallet:
   only submissions for your own request appear, with private photo previews and
   a **Refresh evidence** control. Unrelated wallets see no submissions.
5. On-chain payout/refund remains disabled and labelled; selection is not yet
   persisted (M9).

### All routes

| Route                                      | What to check                                                                                                                                                                                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                                        | Landing page, how-it-works, live or demo preview cards, links to feed/create; wallet connect controls in header.                                                                                                                            |
| `/requests`                                | Separate `Live Supabase` and `DEMO DATA` sections, source/status/category/reward/search filters, sort, empty state, clear filters, browser "Refresh live rows" button, filter persistence across reload.                                    |
| `/requests/[id]`                           | Demo IDs show `DEMO DATA` and local draft card; live UUIDs show `LIVE SUPABASE` with real DB fields, evidence summary, and role-aware links to live submit/review.                                                                          |
| `/requests/new`                            | HTTP 200, create form validation (XLM stroops, 30-day expiry, lat/lng pairing, optional geolocation), `LOCAL BROWSER DRAFT` autosave + Discard, review preview, disabled fund step.                                                         |
| `/requests/[id]/submit`                    | Demo IDs use local draft + preview; live UUIDs submit validated text/photos via `/api/submissions` with a verified wallet session and show a real confirmation + private evidence preview.                                                  |
| `/requests/[id]/review`                    | Demo IDs use local persisted selection preview; live UUIDs render RLS-scoped submissions and 60s signed evidence photos with refresh, while on-chain payout stays disabled.                                                                 |
| `/dashboard`                               | Wallet session card (connect, public key + copy, network, verify/disconnect, expiry), `WalletRequestsPanel` / `WalletSubmissionsPanel` reading wallet's own RLS rows when verified, `sessionStorage` tabs, `LocalDraftsPanel`, demo panels. |
| `/receipts/[id]`                           | Demo IDs only. Receipt preview marked `DEMO DATA` non-final, copy button, disabled refund action.                                                                                                                                           |
| Non-existent path (e.g. `/nope`)           | Returns HTTP 404 with `not-found.tsx` UI.                                                                                                                                                                                                   |
| Unknown dynamic ID (e.g. `/requests/nope`) | Returns HTTP **404** with `<h1>Page not found</h1>` in SSR HTML (and `404` on RSC requests) via `proxy.ts` + `notFound()` defence in depth. Nonexistent or non-public UUIDs also return HTTP 404.                                           |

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
