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

- `app/` — pages and route handlers.
- `components/` — UI components (added from Milestone 5).
- `lib/` — stellar, supabase, validation, metadata, utils (added later).
- `tests/` — unit tests.
