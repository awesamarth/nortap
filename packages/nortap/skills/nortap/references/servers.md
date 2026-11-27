# nortap with JS servers

Register nortap **before** routes and static file middleware, so it sees every page request.

## Hono

```ts
import { Hono } from 'hono'
import { nortap } from 'nortap/hono'
import { nortapConfig } from './nortap.config'

const app = new Hono()
app.use('*', nortap(nortapConfig))
app.get('/blog/:slug', (c) => c.html(renderPost(c.req.param('slug'))))
```

## Express / Connect / node:http

```ts
import express from 'express'
import { nortap } from 'nortap/express'
import { nortapConfig } from './nortap.config'

const app = express()
app.use(nortap(nortapConfig)) // before express.static and routes
app.use(express.static('public'))
```

Behind a reverse proxy or load balancer, make sure `Host` / `X-Forwarded-Host` / `X-Forwarded-Proto`
reach the app (or set `app.set('trust proxy', true)`), because the payment challenge is bound to the
public URL. The middleware doesn't read request bodies, and only `GET` is charged by default.

## Bun, Deno, Elysia, any fetch handler

```ts
import { withNortap } from 'nortap'
import { nortapConfig } from './nortap.config'

Bun.serve({ fetch: withNortap(nortapConfig, handler) })
Deno.serve(withNortap(nortapConfig, handler))
Bun.serve({ fetch: withNortap(nortapConfig, (req) => elysiaApp.handle(req)) }) // Elysia
```

`withNortap(config, handler)` returns `(request, ...args) => Promise<Response>`. Pass a function
instead of a config to build the config from the handler's extra arguments (for example a
Worker's `env`).

## Lower level

```ts
import { createNortap } from 'nortap'
const gate = createNortap(nortapConfig)
const decision = await gate.evaluate(request) // pass | challenge | paid | block | error
```

- `pass`: serve normally.
- `challenge`, `block`, `error`: return `decision.response`.
- `paid`: serve normally and add `decision.headers` (the receipt) to the response.
