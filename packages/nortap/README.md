# nortap

**Charge AI agents, not humans, to read your website.**

Patron lets readers tip the sites their agents read. nortap is the other side of that: the site sets
a price and agents pay before they read.

nortap is a small middleware. When a request comes from an AI agent that identifies itself
(`Claude-User`, `ClaudeBot`, `GPTBot`, `ChatGPT-User`, `PerplexityBot`, Meta Muse's `HatchFeed`, …),
it answers `402 Payment Required` with [MPP](https://mpp.dev) and [x402](https://x402.org) payment
challenges. The agent pays (for example $0.001 in stablecoins on Tempo or Base), retries, and gets
the page plus a `Payment-Receipt`. Human visitors never notice it.

```
human  GET /blog/post   →  200  (untouched)
agent  GET /blog/post   →  402  WWW-Authenticate: Payment method="tempo" …  /  PAYMENT-REQUIRED (x402)
agent  GET /blog/post   →  200  Payment-Receipt: …   (after paying)
```

Payments are built on [`mppx`](https://mpp.dev/sdk/typescript), the official MPP SDK. nortap adds
agent detection, per-path pricing, framework adapters, a CLI and an agent skill.

## Quick start

```sh
npm install nortap
npx nortap init --recipient 0xYourAddress --testnet
```

`init` detects your framework, writes `nortap.config.ts` (plus `proxy.ts` on Next.js), generates
`MPP_SECRET_KEY` into your env file and prints what's left to do. Then:

```sh
npx nortap check http://localhost:3000/some-page   # agents → 402, humans → through. Never pays.
```

### Let your coding agent do it

nortap ships an [Agent Skill](https://agentskills.io) in `skills/nortap/SKILL.md`. Point your agent at
it (`node_modules/nortap/skills/nortap/SKILL.md`), or install it with a skills manager, then ask:
*"add nortap to this site"*.

## Usage

```ts
// nortap.config.ts
import { baseSepolia, tempo, type NortapConfig } from 'nortap'

export const nortapConfig: NortapConfig = {
  price: '0.001', // USD per page
  payments: [
    tempo({ recipient: '0x…', testnet: true }), // MPP on Tempo (pathUSD on testnet, OUSD on mainnet)
    baseSepolia({ recipient: '0x…' }),          // MPP evm + x402 on Base Sepolia
  ],
  routes: { '/premium/*': '0.01', '/pricing': false },
}
```

| Stack | Code |
| --- | --- |
| Next.js 16 (`proxy.ts`) | `export default nortap(nortapConfig)` from `nortap/next` (needs `serverExternalPackages: ['mppx']`) |
| Hono | `app.use('*', nortap(nortapConfig))` from `nortap/hono` |
| Express / Connect / node:http | `app.use(nortap(nortapConfig))` from `nortap/express` |
| Bun, Deno, Workers, any fetch handler | `withNortap(nortapConfig, handler)` from `nortap` |
| Any backend (WordPress, Rails, static…) | Cloudflare Worker template in `templates/cloudflare-worker` |
| Custom | `createNortap(config).evaluate(request)` → `pass` / `challenge` / `paid` / `block` / `error` |

## Payment options

You choose the rails. Every option you configure is offered in the same `402`, and the agent
picks one it supports.

| Helper | Agent pays | You receive |
| --- | --- | --- |
| `tempo({ recipient })` | OUSD / USDC.e on Tempo (MPP) | on Tempo |
| `tempoFacilitator()` | USDC on Base (x402 + MPP) | OUSD on Tempo, via Tempo's x402 facilitator |
| `base({ recipient, facilitator })` / `baseSepolia({ recipient })` | USDC on Base (x402 + MPP) | on Base |
| `celo(…)`, `celoSepolia(…)`, `evm({...})` | USDC / any EIP-3009 token | on that chain |
| any mppx method (`@solana/mpp`, Lightning, Stellar, …) | that method's asset | that method's rail |

## How agents are detected

nortap assumes agents act in good faith and identify themselves. A request counts as an agent when:

- its User-Agent contains a token from the bundled list, taken from
  [ai-robots-txt](https://github.com/ai-robots-txt/ai.robots.txt) (209 tokens, including `Claude-Agent`,
  `Claude-Code`, `HatchFeed`, `Perplexity-User`, `Google-Agent`, …) and matched on token boundaries, or
- it carries MPP/x402 headers (`Authorization: Payment`, `PAYMENT-SIGNATURE`, `Accept-Payment`),
  Web Bot Auth's `Signature-Agent`, or a paying client's `X-Client-Id` / `X-Wallet-Address` (e.g. AgentCash).

It does not try to catch scrapers that disguise themselves as browsers. Googlebot and bingbot are
not charged unless you add them. Link-preview fetchers (`facebookexternalhit`) are allowed free by
default, and `/robots.txt`, sitemaps, `/llms.txt` and `/.well-known/*` are always free.

## Safety

- **Humans are never affected.** Config mistakes, such as a missing env var or an unreachable
  facilitator, only ever cause `503` for agents (or a free read, with `onError: 'allow'`).
- Each challenge is HMAC-bound with `MPP_SECRET_KEY`, scoped to the exact page, and expires in 5 minutes.
- `402` responses are `Cache-Control: no-store`; paid responses are `Cache-Control: private`.
- Run nortap before any CDN or static cache that could serve agents for free.
- For multi-instance deployments, pass a shared replay `store` (see `skills/nortap/references/config.md`).

## Development

See [AGENTS.md](../../AGENTS.md) at the repository root.

## License

MIT
