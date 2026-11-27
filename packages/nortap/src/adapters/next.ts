import { NextResponse } from 'next/server.js'
import { createNortap, type Nortap, type NortapConfig } from '../core.js'

/**
 * Next.js `proxy.ts` (Next 16+, formerly `middleware.ts`).
 *
 * ```ts
 * // proxy.ts
 * import { nortap, tempo } from 'nortap/next'
 *
 * export default nortap({ payments: [tempo({ recipient: process.env.NORTAP_TEMPO_RECIPIENT! })] })
 *
 * export const config = {
 *   matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
 * }
 * ```
 *
 * Humans get `NextResponse.next()` untouched. Agents get a `402` until they pay; paid responses carry
 * the `Payment-Receipt` header.
 */
export function nortap(config: NortapConfig | Nortap) {
  const gate = 'evaluate' in config ? config : createNortap(config)
  return async function proxy(request: Request): Promise<Response> {
    const decision = await gate.evaluate(request)
    switch (decision.action) {
      case 'pass':
        return NextResponse.next()
      case 'paid': {
        const response = NextResponse.next()
        decision.headers.forEach((value, name) => response.headers.set(name, value))
        return response
      }
      default:
        return decision.response
    }
  }
}

export * from '../index.js'
