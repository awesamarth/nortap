import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { createNortap, type Nortap, type NortapConfig } from '../core.js'

type Req = IncomingMessage & { originalUrl?: string; protocol?: string; get?: (name: string) => string | undefined }
type Next = (error?: unknown) => void

function toRequest(req: Req): Request {
  const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]?.trim()
  const protocol =
    req.protocol ?? (forwardedProto || ((req.socket as { encrypted?: boolean }).encrypted ? 'https' : 'http'))
  const host = req.headers['x-forwarded-host'] ?? req.headers.host ?? 'localhost'
  const url = new URL(req.originalUrl ?? req.url ?? '/', `${protocol}://${host}`)
  const headers = new Headers()
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue
    if (Array.isArray(value)) for (const v of value) headers.append(name, v)
    else headers.set(name, String(value))
  }
  // Pages are read with body-less requests; the body stays untouched for your own handlers.
  return new Request(url, { method: req.method ?? 'GET', headers })
}

async function send(res: ServerResponse, response: Response) {
  res.statusCode = response.status
  response.headers.forEach((value, name) => res.setHeader(name, value))
  if (!response.body) return void res.end()
  Readable.fromWeb(response.body as never).pipe(res)
}

/**
 * Express / Connect / plain `node:http` middleware.
 *
 * ```ts
 * import { nortap, tempo } from 'nortap/express'
 *
 * app.use(nortap({ payments: [tempo({ recipient: '0x…' })] }))
 * ```
 */
export function nortap(config: NortapConfig | Nortap) {
  const gate = 'evaluate' in config ? config : createNortap(config)
  return async (req: Req, res: ServerResponse, next: Next) => {
    try {
      const decision = await gate.evaluate(toRequest(req))
      switch (decision.action) {
        case 'pass':
          return next()
        case 'paid':
          decision.headers.forEach((value, name) => res.setHeader(name, value))
          return next()
        default:
          return await send(res, decision.response)
      }
    } catch (error) {
      next(error)
    }
  }
}

export * from '../index.js'
