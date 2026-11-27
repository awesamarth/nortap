---
name: nortap
description: Add nortap to a website so AI agents (ClaudeBot, Claude-User, GPTBot, ChatGPT-User, PerplexityBot, Meta Muse, …) must pay per page with HTTP 402 over MPP or x402, while human visitors read for free. Use when the user wants to charge, monetize, paywall or meter AI agents, crawlers or bots on their site, accept MPP/x402/Tempo/Base payments for page reads, or mentions nortap.
---

# nortap

nortap is middleware that sits in front of a site's pages. Requests from AI agents that identify
themselves (User-Agent tokens such as `Claude-User` or `GPTBot`, or MPP/x402/Web Bot Auth headers)
get `402 Payment Required` with MPP and x402 payment challenges, built with
[mppx](https://mpp.dev/sdk/typescript). After paying, the agent gets the page plus a `Payment-Receipt` header.
Everyone else gets the page untouched. It assumes agents act in good faith; it does not catch
disguised scrapers.

## Workflow

1. **Inspect the project.** Find the framework and where requests enter: `package.json`, an
   existing `proxy.ts`/`middleware.ts` (Next.js), the server entry (`app.use(...)`), or no JS
   server at all (WordPress, Django, Rails, static hosting).
2. **Ask the user** for anything you can't verify. Never invent these:
   - the payout address (a `0x…` address they control),
   - which payment options to offer (see the table below), testnet or mainnet,
   - the price per page (default `$0.001`) and any free or pricier paths.
3. **Install and scaffold:**
   ```sh
   npm install nortap          # or bun add / pnpm add / yarn add
   npx nortap init --recipient 0x… --payments tempo,base-sepolia --testnet --json
   ```
   `init` detects next/hono/express (or pass `--framework next|hono|express|fetch`), writes
   `nortap.config.ts`, writes `proxy.ts` for Next.js (plus `next.config.ts` if missing), adds
   `MPP_SECRET_KEY` (random, generated) and `NORTAP_*` vars to `.env.local`/`.env`, and lists any
   remaining steps under `todo`. It never overwrites existing files without `--force`.
4. **Wire it in** using the reference for the stack:
   - Next.js → [references/next.md](references/next.md)
   - Hono, Express, Connect, node:http, Bun, Deno, Elysia → [references/servers.md](references/servers.md)
   - Any other backend or static host → [references/any-site.md](references/any-site.md) (Cloudflare Worker)
5. **Configure payments and pricing** → [references/payments.md](references/payments.md),
   [references/config.md](references/config.md).
6. **Add the env vars to the hosting provider.** `MPP_SECRET_KEY` is a secret (at least 32 bytes):
   keep it server-side, never commit it, and use a different value per environment.
7. **Verify** with the app running (this never pays):
   ```sh
   npx nortap check http://localhost:3000/some-page --json
   ```
   Pass means the human request is not `402` and the agent request is `402` with at least one offer.
   Also check that a page still renders normally in a browser. If it fails, see
   [references/troubleshooting.md](references/troubleshooting.md).

## Choosing payment options

| Helper | Agent pays | Site receives | Needs |
| --- | --- | --- | --- |
| `tempo({ recipient })` | OUSD or USDC.e on Tempo (MPP) | same, on Tempo | an address |
| `tempo({ recipient, testnet: true })` | pathUSD on Tempo testnet | testnet funds | an address |
| `tempoFacilitator()` | USDC on Base (x402 + MPP `evm`) | OUSD on Tempo, a few minutes later | `TEMPO_API_KEY` (`mpp:write`), `TEMPO_PAYOUT_ADDRESS` |
| `baseSepolia({ recipient })` | USDC on Base Sepolia (x402 + MPP `evm`) | same | an address (uses the public x402.org facilitator) |
| `base({ recipient, facilitator })` | USDC on Base (x402 + MPP `evm`) | same | a mainnet x402 facilitator |
| `celo(…)`, `celoSepolia(…)`, `evm({...})` | USDC / any EIP-3009 token | same | an x402 facilitator |
| any mppx method, e.g. `solana.charge()` from `@solana/mpp/server` | that method's asset | same | that package |

Sensible defaults: testnet → `tempo({ testnet: true })` + `baseSepolia()`. Mainnet →
`tempo()` + `tempoFacilitator()`, which covers MPP on Tempo and x402 on Base. Don't combine two
helpers that settle on the same chain and token (for example `base()` and `tempoFacilitator()`);
nortap rejects that.

## Rules

- Don't make a real payment to test. `nortap check` and a plain `curl -A "Claude-User/1.0"` are enough.
- Don't change behaviour for humans: no redirects, cookies, or blocking based on nortap.
- nortap must run **before** any cache or static file handler that would serve agents without it.
- Never log `Authorization: Payment`, `Payment-Authorization`, `PAYMENT-SIGNATURE` or `Payment-Receipt` headers.
- Keep the default free paths (`/robots.txt`, sitemaps, `/llms.txt`, `/.well-known/*`) unless the user asks otherwise.
- If the user already has a `proxy.ts`/middleware, compose with it instead of replacing it (see references/next.md).
