# CrowdSignal — Frontend

[![Build & Test](https://github.com/CrowdSignal-app/crowdsignal-frontend/actions/workflows/ci.yml/badge.svg)](https://github.com/CrowdSignal-app/crowdsignal-frontend/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Stellar Testnet](https://img.shields.io/badge/Stellar-Testnet-purple.svg)](https://stellar.org)

**CrowdSignal** lets people pay for timely, evidence-backed local information with rewards held and released transparently through a **Soroban Smart Contract** on **Stellar Testnet**.

---

## 🔗 Quick Links & Repositories

| Component | Description | Links |
|-----------|-------------|-------|
| **Frontend App** | Next.js 16 (App Router) + Tailwind CSS | [GitHub Repo](https://github.com/CrowdSignal-app/crowdsignal-frontend) |
| **Backend & DB** | Supabase Postgres + RLS Security Policies | [GitHub Repo](https://github.com/CrowdSignal-app/crowdsignal-backend) |
| **Smart Contracts** | Rust + Soroban Escrow Contract | [GitHub Repo](https://github.com/CrowdSignal-app/crowdsignal-contracts) |
| **Documentation** | System Architecture, Specs, Security Audit | [GitHub Repo](https://github.com/CrowdSignal-app/crowdsignal-docs) |

---

## ⚡ Deployed Smart Contract (Stellar Testnet)

- **Escrow Contract ID:** [`CDP5TLT7KDQX74OM2KFPR2DLCP3QK2ASPK6O4P4GZISPGTAOM27YYFF5`](https://stellar.expert/explorer/testnet/contract/CDP5TLT7KDQX74OM2KFPR2DLCP3QK2ASPK6O4P4GZISPGTAOM27YYFF5)
- **Native XLM SAC:** [`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`](https://stellar.expert/explorer/testnet/account/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC)
- **Deployer Account:** [`GARY2XCYEQRZ3G62KJCULUHIANMGV6L7NSGCFZYG7IJ47VE6P2CDCHGC`](https://stellar.expert/explorer/testnet/account/GARY2XCYEQRZ3G62KJCULUHIANMGV6L7NSGCFZYG7IJ47VE6P2CDCHGC)
- **Deploy Tx Hash:** [`09f4ec23c1cae2f315faae553c32d9d1d5153e75c30f87f10bfb3ee6d6bf35fc`](https://stellar.expert/explorer/testnet/tx/09f4ec23c1cae2f315faae553c32d9d1d5153e75c30f87f10bfb3ee6d6bf35fc)
- **Initialize Tx Hash:** [`d9a1c98da3370b51a19b0d869da6bc15f429dc7a423ca2a7a3a10ee16f4fbb29`](https://stellar.expert/explorer/testnet/tx/d9a1c98da3370b51a19b0d869da6bc15f429dc7a423ca2a7a3a10ee16f4fbb29)
- **Network RPC:** `https://soroban-testnet.stellar.org`

---

## 🛠️ Tech Stack & Architecture

- **Framework:** Next.js 16 (App Router with `cacheComponents` & `partialPrefetching`)
- **Language:** TypeScript (Strict Mode)
- **Styling:** Tailwind CSS + Radix UI / Shadcn
- **Blockchain:** Stellar Soroban SDK + `@stellar/varial-sdk` (Freighter adapter)
- **Database & Auth:** Supabase (PostgreSQL with Row Level Security & SEP-53 Wallet Challenge Auth)
- **Storage:** Private Supabase Storage Bucket for Evidence Images (60s signed access URLs)

---

## 🚀 Environment Setup

Copy `.env.example` to `.env.local` and configure your environment variables:

```bash
# Public Variables (Browser & Server)
NEXT_PUBLIC_SUPABASE_URL=https://<your-project-id>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<your-publishable-key>
NEXT_PUBLIC_STELLAR_NETWORK=TESTNET
NEXT_PUBLIC_SOROBAN_RPC_URL=https://soroban-testnet.stellar.org
NEXT_PUBLIC_HORIZON_URL=https://horizon-testnet.stellar.org
NEXT_PUBLIC_ESCROW_CONTRACT_ID=CDP5TLT7KDQX74OM2KFPR2DLCP3QK2ASPK6O4P4GZISPGTAOM27YYFF5
NEXT_PUBLIC_NATIVE_XLM_SAC=CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC

# Private Server-Only Variables (Never prefix with NEXT_PUBLIC_)
SUPABASE_URL=https://<your-project-id>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<your-secret-key>
SUPABASE_JWT_SECRET=<your-jwt-secret>
```

---

## 💻 Local Development Commands

```bash
npm install          # Install dependencies
npm run dev          # Start local dev server (http://localhost:3000)
npm run build        # Build for production
npm run lint         # ESLint checks
npm run typecheck    # TypeScript strict check
npm test             # Run 125 frontend unit & integration tests
```

---

## 🔒 Security & Authentication Highlights

1. **Zero Private Key Exposure:** All signing happens securely in the user's Freighter/Varial wallet extension.
2. **SEP-53 Wallet Verification:** 5-line challenge message signed off-chain (0 XLM cost) to issue temporary in-memory JWTs.
3. **Chain-Authoritative State:** Database state is strictly a projection; Soroban contract execution is the source of truth for funds.
4. **Private Evidence Isolation:** Photo uploads are stored in private S3/Supabase storage and rendered using short-lived signed URLs available only to authorized requesters/contributors.

---

## 📜 License

Distributed under the MIT License. See `LICENSE` for details.