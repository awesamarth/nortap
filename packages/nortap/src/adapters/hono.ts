import type { MiddlewareHandler } from 'hono'
import { createNortap, type Nortap, type NortapConfig, withHeaders } from '../core.js'

/**
 * Hono middleware.
 *
 * ```ts
 * import { nortap, tempo } from 'nortap/hono'
 *
 * app.use('*', nortap({ payments: [tempo({ recipient: '0x…' })] }))
 * ```
 */
export function nortap(config: NortapConfig | Nortap): MiddlewareHandler {
  const gate = 'evaluate' in config ? config : createNortap(config)
  return async (c, next) => {
    const decision = await gate.evaluate(c.req.raw)
    switch (decision.action) {
      case 'pass':
        return next()
      case 'paid':
        await next()
        c.res = withHeaders(c.res, decision.headers)
        return
      default:
        return decision.response
    }
  }
}

export * from '../index.js'
