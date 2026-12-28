# CrowdSignal — Frontend

Next.js (App Router) + TypeScript + Tailwind frontend for **CrowdSignal**:
pay for timely, evidence-backed local information, with rewards held and
released through a Soroban escrow contract on **Stellar Testnet**.

> **Status:** Milestone 2 scaffold — baseline only. Product pages,
> wallet integration, and chain flow are built in later milestones.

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

| Command             | Purpose                                      |
| ------------------- | -------------------------------------------- |
| `npm run dev`       | Start the dev server (http://localhost:3000) |
| `npm run build`     | Production build                             |
| `npm run start`     | Serve the production build                   |
| `npm run lint`      | ESLint                                       |
| `npm run typecheck` | TypeScript strict type-check                 |
| `npm test`          | Unit tests (Vitest)                          |
| `npm run format`    | Prettier write                               |

## Related repositories

- [`crowdsignal-contracts`](https://github.com/CrowdSignal-app/crowdsignal-contracts) — Soroban escrow contract
- [`crowdsignal-backend`](https://github.com/CrowdSignal-app/crowdsignal-backend) — Supabase migrations, schema, RLS
- [`crowdsignal-docs`](https://github.com/CrowdSignal-app/crowdsignal-docs) — architecture, decisions, security, test plan

## Notes

- Stellar **Testnet** only. Testnet XLM has no real-world value.
- No secrets are committed; `.env.local` is gitignored.
