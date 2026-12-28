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
- Never put full text, photos, exact contributor coordinates, or personal
  information on-chain.
- Label seeded examples `DEMO DATA`.
- Never use floating-point for money — integer stroops only.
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

Copy `.env.example` to `.env.local` and fill in real values locally.
Never commit `.env.local` or any secret.

## Structure

- `app/` — App Router pages, loading/error/not-found boundaries.
- `components/` — client and presentational components/forms.
- `lib/` — `format.ts` (integer stroops), `metadata.ts` (canonical hash),
  `validation.ts` (client validation), `demo-data.ts` (DEMO DATA fixtures),
  `types.ts`.
- `tests/` — Vitest unit tests (`TZ=UTC` set in `vitest.config.mts`).

## Milestone status

- Milestone 2 baseline: `a6492b5`.
- Milestone 5 (frontend experience): implemented in working tree, pending gate
  approval. Only use `DEMO DATA` fixtures — no wallet connection, DB writes, or
  chain transactions yet.

## Conventions / gotchas

- Next.js 16 with `cacheComponents: true` and `partialPrefetching: true`:
  `usePathname()` (client hooks) must sit inside `<Suspense>` (see `SiteHeader`).
  Dynamic demo `[id]` pages use `generateStaticParams` + `export const instant = false`
  and `await params` directly, calling `notFound()` for unknown IDs. With Cache
  Components, request-time `notFound()` for unlisted dynamic IDs streams the
  not-found UI after the app shell (`200` HTTP status + `noindex`); this is
  documented Next 16 behavior, not a bug. Consult `node_modules/next/dist/docs/`
  before changing routing/rendering code (AGENTS.md).
- Canonical metadata hash must stay byte-identical with
  `crowdsignal-backend/src/metadata.ts`: 4 optional presence flags in order
  (`location_description`, `latitude/longitude` pair, `radius_meters`,
  `evidence_guidance`); latitude and longitude must both be present or both
  absent (lat [-90, 90], lon [-180, 180]) as i64 LE microdegrees; reward i128 LE;
  expiry u64 LE. Do not import across sibling repo directories in committed code.
