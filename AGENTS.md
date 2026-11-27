# AGENTS.md

nortap: middleware that charges AI agents (not humans) for page reads with HTTP 402 over MPP and
x402. Payments are built on `mppx`.

## Layout

```
packages/nortap/            the npm package
  src/core.ts               createNortap(): detection → pricing → mppx charge → Decision
  src/detect.ts             User-Agent token matcher + protocol header signals
  src/payments.ts           payment helpers (tempo, base, baseSepolia, tempoFacilitator, evm, …)
  src/adapters/*.ts         next (proxy.ts), hono, express, fetch (withNortap)
  src/cli.ts                `nortap init` / `nortap check`
  src/data/agents.ts        GENERATED from ai-robots-txt; regenerate, don't edit
  skills/nortap/            Agent Skill shipped in the npm package (for agents integrating nortap)
  test/                     bun test
examples/next-blog/         Next.js 16 demo (proxy.ts, nortap.config.ts)
templates/cloudflare-worker/ nortap in front of any origin
```

## Commands (use bun)

```sh
bun install
bun run typecheck            # tsc --noEmit (TypeScript 7)
bun run test                 # bun test in packages/nortap
bun run build                # emits packages/nortap/dist
bun run agents:update        # refresh src/data/agents.ts from ai-robots-txt
```

End-to-end check without paying:

```sh
cd examples/next-blog && node_modules/.bin/next build && node_modules/.bin/next start -p 3100
node packages/nortap/dist/cli.js check http://localhost:3100/blog/hello-agents
```

Run long-lived servers in tmux (`tmux new -d -s next '…'`), not in the foreground.

## Rules

- **Never make real payments** in tests or checks. A `402` is the success condition.
- **The human path must not touch mppx or throw.** Config and payment errors become agent-only
  `Decision`s (`error` → 503). Keep validation inside `build()` and `init()`, not in helper constructors.
- Follow mpp.dev docs and the installed mppx types (`node_modules/mppx/dist/**/*.d.ts`) over memory.
  The docs index is https://mpp.dev/llms.txt; any page is available as markdown by appending `.md`.
- Bind challenges to the page (`scope: "METHOD /path"`), and keep `402` responses `no-store`.
- Never log payment credentials or receipts (`Authorization: Payment`, `PAYMENT-SIGNATURE`, `Payment-Receipt`).
- Keep the public API small. New payment rails are helpers in `payments.ts` that return a
  `NortapPayment` with a unique `rail`.
- When behaviour changes, update `skills/nortap/` and the README in the same change.

## Known constraints

- mppx dynamically imports `@modelcontextprotocol/sdk/types.js`. Bundlers need
  `serverExternalPackages: ['mppx']` (Next.js) or an alias to a stub (wrangler/esbuild). Worth
  reporting upstream.
- Without a shared `store`, Tempo replay protection is per instance (nortap's deliberate default for
  page reads; see config.md).
