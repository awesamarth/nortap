# nortap config reference

```ts
import { Store, tempo, type NortapConfig } from 'nortap'

export const nortapConfig: NortapConfig = {
  payments: [tempo({ recipient: process.env.NORTAP_RECIPIENT! })], // required, see payments.md
  price: '0.001',                       // USD per page read (default 0.001)
  routes: {                             // first matching pattern wins; `*` matches anything incl. "/"
    '/blog/*': '0.002',
    '/pricing': false,                  // free for agents
  },
  free: ['/press/*'],                   // always free (added to the defaults)
  defaultFree: true,                    // keep /robots.txt, sitemaps, /llms.txt, /.well-known/*, favicons
  methods: ['GET'],                     // HTTP methods that cost money; HEAD/OPTIONS stay free
  agents: {
    include: ['MyCustomAgent'],         // extra User-Agent tokens
    exclude: ['Applebot'],              // drop tokens from the bundled list (treated like humans)
    allow: ['facebookexternalhit'],     // detected but free (default: link previews)
    block: ['Bytespider'],              // 403
    protocolSignals: true,              // MPP/x402/Accept-Payment/Signature-Agent headers mark agents
    detect: (req) => undefined,         // your own classifier: true | false | undefined
  },
  description: ({ url }) => `Read ${url.pathname}`, // shown to the agent in the challenge
  secretKey: process.env.MPP_SECRET_KEY, // default: MPP_SECRET_KEY
  realm: 'example.com',                 // default: auto (env, then request hostname)
  store: Store.redis(client),           // shared replay store for multi-instance deployments
  onError: 'deny',                      // payment failures: 'deny' → 503 for agents, 'allow' → free read
  onDecision: (decision, request) => {}, // logging/analytics hook
}
```

## How agents are detected

1. Requests that already carry a payment credential (`Authorization: Payment`,
   `Payment-Authorization`, `PAYMENT-SIGNATURE`) are always processed.
2. The User-Agent matches a bundled token list (from github.com/ai-robots-txt/ai.robots.txt plus a few
   extras such as `mppx`). Matching is case-insensitive and on token boundaries.
3. `Accept-Payment` (MPP-aware clients) or `Signature-Agent` (Web Bot Auth) headers.
4. Paying clients that send a generic User-Agent but identify themselves with `X-Client-Id`
   (a known token, e.g. `agentcash@0.17.1`) or `X-Wallet-Address`.

Everything else is treated as human. Search engine crawlers such as Googlebot and bingbot aren't in
the list. To charge them, add them with `agents.include`.

## Replay store

Each challenge is bound to the page (`scope: "GET /path"`) and expires after 5 minutes. With no
`store`, replay protection is per instance: on multi-instance or serverless deployments, one Tempo
payment could re-read the same page on another instance within that window. For strict
protection, pass a shared `AtomicStore` (`Store.redis`, `Store.upstash` or `Store.cloudflare`
from mppx; they need an atomic `update`). See https://mpp.dev/sdk/typescript/server/Method.tempo.charge#store-optional
