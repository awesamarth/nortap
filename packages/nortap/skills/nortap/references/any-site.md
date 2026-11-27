# nortap in front of any site (Cloudflare Worker)

Use this for sites without a JS server you can edit, such as WordPress, Django, Rails, Laravel,
or static hosting. A Worker on the site's route runs nortap and forwards humans and paid agents
to the origin.

Template: `templates/cloudflare-worker` in the nortap repository.

```ts
// src/index.ts
import { baseSepolia, tempo, withNortap } from 'nortap'

export default {
  fetch: withNortap(
    (env: Env) => ({
      secretKey: env.MPP_SECRET_KEY,
      payments: [tempo({ recipient: env.NORTAP_RECIPIENT, testnet: env.NORTAP_TESTNET === 'true' })],
    }),
    (request) => fetch(request), // on the site's own route this reaches the origin
  ),
}
```

```jsonc
// wrangler.jsonc (relevant parts)
{
  "compatibility_flags": ["nodejs_compat"],
  // mppx lazily imports the MCP SDK; nortap doesn't use it. Point it at a tiny stub:
  "alias": { "@modelcontextprotocol/sdk/types.js": "./src/mcp-stub.ts" },
  "routes": [{ "pattern": "example.com/*", "zone_name": "example.com" }],
  "vars": { "NORTAP_RECIPIENT": "0x…", "NORTAP_TESTNET": "true" }
}
```

```ts
// src/mcp-stub.ts
export class McpError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) { super(message) }
}
```

Steps:

1. Put the secret in place: `wrangler secret put MPP_SECRET_KEY` (value from `openssl rand -base64 32`).
2. Deploy with `wrangler deploy`.
3. Verify with `npx nortap check https://example.com/some-page`.

To run the Worker on a different hostname, set `ORIGIN_URL` and rewrite the request to it, as the
template does. The same `withNortap` pattern works on other edge platforms (Vercel or Netlify edge
functions, Deno Deploy) with their own way of forwarding to the origin.

CDN caching: the Worker must run before any cache that could serve an agent a page for free.
Cloudflare Workers on a route run before the cache.
