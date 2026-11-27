# nortap with Next.js

Next.js 16 renamed `middleware.ts` to `proxy.ts`. Proxy runs on the Node.js runtime, before
routes and the cache, which is exactly where nortap belongs. The file lives at the project root,
or in `src/` when the app uses `src/app`.

## proxy.ts

```ts
// proxy.ts
import { nortap } from 'nortap/next'
import { nortapConfig } from './nortap.config'

export default nortap(nortapConfig)

export const config = {
  // Skip Next.js internals and static assets. Must be a literal (statically analysed).
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
```

```ts
// nortap.config.ts
import { baseSepolia, tempo, type NortapConfig } from 'nortap'

const recipient = process.env.NORTAP_RECIPIENT!
const testnet = process.env.NORTAP_TESTNET === 'true'

export const nortapConfig: NortapConfig = {
  price: '0.001',
  payments: [tempo({ recipient, testnet }), baseSepolia({ recipient })],
}
```

## next.config: required

Turbopack can't bundle an optional import inside mppx into the proxy. Load mppx from
`node_modules` instead:

```ts
// next.config.ts
const nextConfig = {
  serverExternalPackages: ['mppx'],
}
export default nextConfig
```

Without it, `next build` fails with `Module not found: Can't resolve '@modelcontextprotocol/sdk/types.js'`.
`nortap init` writes this file when none exists; otherwise add the key to the existing config.

## Composing with an existing proxy

If the project already has a `proxy.ts` (auth, i18n, redirects), call nortap's decision API first and
fall through to the existing logic:

```ts
import { NextResponse, type NextRequest } from 'next/server'
import { createNortap } from 'nortap'
import { nortapConfig } from './nortap.config'

const gate = createNortap(nortapConfig)

export default async function proxy(request: NextRequest) {
  const decision = await gate.evaluate(request)
  if (decision.action === 'challenge' || decision.action === 'block' || decision.action === 'error')
    return decision.response

  const response = existingProxyLogic(request) // your current code, returning a NextResponse
  if (decision.action === 'paid') decision.headers.forEach((v, k) => response.headers.set(k, v))
  return response
}
```

Keep the existing `config.matcher`, and make sure it still covers the pages that should be paid.

## Older Next.js (15)

The file is `middleware.ts` and runs on the Edge runtime by default. nortap is built and tested for
the Node.js runtime (Next 16 proxy). On Next 15.5+, set `export const config = { runtime: 'nodejs', matcher: [...] }`
in `middleware.ts`. This setup is untested, so verify it with `nortap check`.

## Deploying (Vercel and other serverless hosts)

- Add `MPP_SECRET_KEY`, `NORTAP_RECIPIENT`, `NORTAP_TESTNET` (and any `TEMPO_*`) in the project's env settings.
- Without a `store`, nortap keeps replay protection per instance. For strict protection across
  instances, pass a shared atomic store. See config.md.
- Static and ISR pages are fine: the proxy runs before the cache.
