import { createNortap, type Nortap, type NortapConfig } from '../core.js'

type Handler<Args extends unknown[]> = (request: Request, ...args: Args) => Response | Promise<Response>

const isGate = (value: unknown): value is Nortap =>
  typeof value === 'object' && value !== null && typeof (value as Nortap).evaluate === 'function'

/**
 * Wraps any fetch-style handler (Bun.serve, Deno.serve, Cloudflare Workers, Vercel/Netlify edge
 * functions, Elysia, …). Humans and free reads go straight to `handler`; agents pay first.
 *
 * Pass a function as `config` to build it from the handler's extra arguments on first use, e.g.
 * a Cloudflare Worker's `env`:
 *
 * ```ts
 * export default {
 *   fetch: withNortap((env) => ({ secretKey: env.MPP_SECRET_KEY, payments: [...] }), (req) => fetch(req)),
 * }
 * ```
 */
export function withNortap<Args extends unknown[]>(
  config: NortapConfig | Nortap | ((...args: Args) => NortapConfig),
  handler: Handler<Args>,
): (request: Request, ...args: Args) => Promise<Response> {
  let gate: Nortap | undefined = typeof config === 'function' ? undefined : isGate(config) ? config : createNortap(config)
  return async (request, ...args) => {
    gate ??= createNortap((config as (...args: Args) => NortapConfig)(...args))
    return gate.handle(request, (req) => handler(req, ...args))
  }
}
