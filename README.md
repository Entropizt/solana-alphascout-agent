# Solana AlphaScout & Treasury Agent

**Track: AI Agents with CoinGecko Data**

Data powered by CoinGecko API

An autonomous AI agent that audits Solana treasuries and scouts liquid DEX pools. Every
run is a self-planned, multi-step tool sequence: the agent resolves the mission, calls
CoinGecko price and on-chain pool endpoints, scores risk, and emits an evidence-backed memo
plus a machine-readable JSON rebalancing plan. Nothing is a black box — the console renders
the full tool-call trace (endpoint, status, latency, cache/fallback source, extracted signal).

## What the agent does

- **Treasury audit** — prices a Solana SPL treasury basket (SOL, JUP, JTO, PYTH) via CoinGecko Simple Price, with 24h change and 8-decimal precision quotes.
- **Pool scout** — pulls trending Solana DEX pools (Raydium, Orca, Meteora) from the CoinGecko
  Onchain Trending Pools API and ranks them by USD liquidity, 24h volume, swap count and volatility.
- **Risk scoring** — folds realised 24h pool volatility, the number of stale/fallback steps and
  mission-specific penalties into a single 0–100 risk score.
- **Plan generation** — compiles a JSON execution plan (`accumulate` / `hold` / `trim`, allocation % and USD size) for the signer to submit on-chain.
- **Trace transparency** — every response carries `toolTrace[]` (`endpoint`, `status`, `latencyMs`, `source`, `insight`) plus an `evidenceMemo` quoting the same numbers.

## Repository layout

```text
dev/server.mjs         # autonomous agent engine, CoinGecko proxy + static server (Node, zero deps)
site/index.html        # mission console UI: trace, verdict, allocation cards
site/app.js            # client: mission/budget switching, trace rendering, JSON copy
site/styles.css        # console styling
scripts/e2e_verify.mjs # end-to-end checks against a live local server
docs/screenshots/      # UI screenshots (see Screenshots section)
env.example            # environment template, placeholder values only
```

## How Coingecko API is used

The browser never talks to CoinGecko directly. `dev/server.mjs` proxies every call server-side
and runs a fixed three-step tool sequence per mission:

| Step | CoinGecko endpoint | Purpose |
| --- | --- | --- |
| 1 | `GET /simple/price?ids=<mission ids>&vs_currencies=usd&include_24hr_change=true` | spot prices + 24h change for the mission basket |
| 2 | `GET /simple/price?ids=<mission ids>&vs_currencies=usd&precision=8` | high-precision quotes for sub-cent SPL assets |
| 3 | `GET /onchain/networks/solana/trending_pools?include_network=solana` | trending Solana pools: TVL, volume, tx count, 24h move |

- **Multi-step chaining.** Step 1 defines the priced universe, step 2 refines precision for
  illiquid and meme assets, step 3 adds the on-chain liquidity layer. Volatility read from step 3
  drives the risk score and the allocation tilt in the plan; steps run sequentially and each one is
  logged separately in the trace.
- **Server-side caching (45s TTL).** Every endpoint response is memoised in an in-memory map with
  `TTL_MS = 45_000`. Repeat runs inside the window return `cache-hit (TTL 45s)` — this keeps demos
  inside free/demo rate limits and makes repeated agent runs fast and reproducible.
- **Keys and graceful degradation.** Requests go to `pro-api.coingecko.com` with
  `x-cg-pro-api-key` when a key is set, then retry `api.coingecko.com` with `x-cg-demo-api-key`.
  If both fail, the agent serves a deterministic fallback dataset, marks the step `fallback` and
  charges it to the risk score instead of erroring. Secrets come only from environment variables —
  never hard-coded, never committed.
- **Attribution.** The exact string **Data powered by CoinGecko API** is rendered in the header pill
  and page footer, embedded in every evidence memo and returned in the `attribution` field of every
  agent response, as required by the CoinGecko attribution policy.

## How Solana is used

- **SPL treasury analysis.** Missions describe Solana treasury baskets as SPL token sets
  (`SOL, JUP, JTO, PYTH` for the DeFi treasury, `BONK, WIF` for the meme watchlist). The agent maps
  each mint to its CoinGecko id, prices the whole book in USD and derives per-asset weights,
  concentration and 24h drift — the audit trail a DAO treasury reviewer needs.
- **On-chain Solana liquidity.** The pools call is scoped to `networks/solana`, so liquidity
  (reserve USD, 24h volume, transaction count, price change) comes from real Solana AMMs — Raydium,
  Orca and Meteora. Thin or highly volatile pools are penalised, deep pools with healthy turnover
  are promoted into the scout shortlist.
- **JSON rebalancing plans.** Each run returns `rebalancePlan.actions[]`: one action per SPL asset
  with `action`, `allocationPct`, `usd` size and a `reason` citing the CoinGecko evidence. Sizes
  respect the treasury budget, tilt is applied to the SOL core when volatility rises, and the plan
  is copyable as JSON straight from the console.
- **Non-custodial by design.** The agent only plans and explains; it never holds keys and never
  signs. Execution stays with the treasury signer via a Solana swap aggregator.

## Mission presets

| UI preset | `mission` id | Assets | Actions in plan |
| --- | --- | --- | --- |
| DeFi Treasury Audit | `treasury-defi` | SOL, JUP, JTO, PYTH | 4 |
| Trending Pools Scout | `alpha-pools` | SOL | 1 |
| Meme Risk Watch | `meme-risk` | BONK, WIF | 2 |

## Quick Start

Requirements: Node.js 18+ (built-in `fetch` and static file serving; no `npm install` needed).

```bash
cp env.example .env
node dev/server.mjs
```

Then open <http://localhost:5173>. The `.env` file ships with placeholder values only — no real
keys are committed, and `.env` is git-ignored. Without any key the agent still runs end-to-end on
deterministic fallback data and labels those steps in the trace.

## Configuration

| Variable | Required | Purpose |
| --- | --- | --- |
| `PORT` | no | HTTP port, default `5173` |
| `COINGECKO_API_KEY` | no | Pro or demo CoinGecko key; empty = fallback dataset |
| `STRATA_BASE_URL` | no | OpenAI-compatible endpoint; empty = built-in autonomous engine |
| `STRATA_API_KEY` | no | Bearer token for the endpoint above |
| `STRATA_MODEL` | no | Reasoner model name used for memo enrichment |

## API surface

- `GET /api/health` — `{ ok, mode, cacheSize }`, where `mode` is `strata-hybrid` or `cloud-autonomous`.
- `GET /api/agent/run?mission=treasury-defi&budget=10000` — full agent run: `toolTrace`,
  `riskScore`, `volatility24hPct`, `evidenceMemo`, `rebalancePlan`, `attribution`, `generatedAt`.
  Budget is clamped to 100–1,000,000 USD; unknown missions return `400`.

Verify locally with `node scripts/e2e_verify.mjs` — it boots the server on port 5198 and checks the
UI, health route, both missions, the 3-step trace shape and the attribution string.

## Screenshots

Placeholders — drop real captures into `docs/screenshots/` with these exact file names:

![Agent tool-call trace](docs/screenshots/01-agent-trace.png)
*Fig. 1 — Agent tool-call trace: three CoinGecko steps with status, latency and extracted signals.*

![Treasury rebalancing plan](docs/screenshots/02-treasury-plan.png)
*Fig. 2 — Evidence memo and JSON rebalancing plan for a Solana treasury audit.*

![Solana pool scout](docs/screenshots/03-pool-scout.png)
*Fig. 3 — Trending Solana DEX pools ranked by liquidity and 24h volume.*

## Notes

- Autonomous output, not financial advice — verify every on-chain action before signing.
- Rate limits: the 45s server-side cache absorbs repeat runs, add a demo key before public demos. License: MIT (add a `LICENSE` file before publishing).

---

**Data powered by CoinGecko API**
