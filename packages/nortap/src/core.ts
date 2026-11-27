import { Mppx, Store } from 'mppx/server'
import { type AgentMatch, createDetector, createUserAgentMatcher, type DetectOptions, hasPaymentCredential } from './detect.js'
import { buildPayments, type PaymentInput } from './payments.js'

/** A price in US dollars (display units), e.g. `'0.001'` or `0.01`. */
export type Price = string | number

export type PriceContext = { request: Request; url: URL; agent: AgentMatch }

export type AgentsConfig = DetectOptions & {
  /** Agent tokens that read for free (e.g. link-preview fetchers). Default: `['facebookexternalhit']`. */
  allow?: readonly string[]
  /** Agent tokens that are refused with `403`, even if they would pay. */
  block?: readonly string[]
  /**
   * Your own classifier. Return `true` to treat the request as an agent, `false` to treat it as a
   * human, or `undefined` to fall back to nortap's detection.
   */
  detect?: (request: Request) => boolean | undefined
}

export type NortapConfig = {
  /**
   * Where agents can pay. Order is the order offers appear in the `402`.
   * Use nortap helpers (`tempo()`, `base()`, `baseSepolia()`, `tempoFacilitator()`, …)
   * or any mppx server method (e.g. `solana.charge()` from `@solana/mpp/server`).
   */
  payments: readonly PaymentInput[]
  /** Default price per page read, in USD. Default: `'0.001'`. */
  price?: Price
  /**
   * Per-path prices. Keys are path patterns (`*` matches anything, including `/`); the first
   * matching key wins. `false` or `0` makes matching paths free for agents.
   * @example { '/blog/*': '0.002', '/pricing': false }
   */
  routes?: Record<string, Price | false>
  /** Paths that are always free. Added to the defaults unless `defaultFree: false`. */
  free?: readonly string[]
  /** Keep the default free paths (`/robots.txt`, sitemaps, `/llms.txt`, `/.well-known/*`, favicons). Default: `true`. */
  defaultFree?: boolean
  /** HTTP methods that cost money. Default: `['GET']`. HEAD/OPTIONS stay free. */
  methods?: readonly string[]
  /** Which agents pay, which are free, which are blocked. */
  agents?: AgentsConfig
  /** Text shown to the agent in the payment Challenge. */
  description?: string | ((context: PriceContext) => string)
  /** HMAC key for stateless Challenges, at least 32 bytes. Default: `MPP_SECRET_KEY`. */
  secretKey?: string
  /** Realm (your hostname). Default: mppx auto-detection, then the request hostname. */
  realm?: string
  /**
   * Shared atomic store for replay protection (required by mppx for Tempo in production and on
   * serverless). Use `Store.redis()`, `Store.upstash()` or `Store.cloudflare()` from `mppx/server`.
   */
  store?: Store.AtomicStore
  /**
   * What agents get if payment processing itself fails (facilitator down, bad config, …).
   * `'deny'` (default) answers `503`; `'allow'` lets the agent read for free. Humans are never affected.
   */
  onError?: 'deny' | 'allow'
  /** Observe every decision (logging, analytics). Never log payment headers. */
  onDecision?: (decision: Decision, request: Request) => void
}

type ChargeResult =
  | { status: 402; challenge: Response }
  | { status: 200; withReceipt: (response: Response) => Response | Promise<Response> }
  | { status: number; challenge: Response }
type ChargeIntent = (options: Record<string, unknown>) => (request: Request) => Promise<ChargeResult>

export type PassReason = 'human' | 'method' | 'free-path' | 'free-route' | 'allowed-agent' | 'error-allowed'

export type Decision =
  | { action: 'pass'; reason: PassReason; agent?: AgentMatch }
  | { action: 'block'; agent: AgentMatch; response: Response }
  | { action: 'challenge'; agent: AgentMatch; price: string; response: Response }
  | { action: 'paid'; agent: AgentMatch; price: string; headers: Headers }
  | { action: 'error'; agent: AgentMatch; error: unknown; response: Response }

export const DEFAULT_PRICE = '0.001'
export const DEFAULT_FREE_PATHS = [
  '/robots.txt',
  '/sitemap.xml',
  '/sitemap*.xml',
  '/llms.txt',
  '/llms-full.txt',
  '/.well-known/*',
  '/favicon.ico',
  '/favicon*',
  '/apple-touch-icon*',
] as const
export const DEFAULT_ALLOWED_AGENTS = ['facebookexternalhit'] as const

/** Response headers a paid request should carry back to the agent. */
const RECEIPT_HEADERS = ['payment-receipt', 'payment-response', 'cache-control'] as const

const toPattern = (glob: string) =>
  new RegExp(`^${glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*')}$`)

export function normalizePrice(price: Price): string {
  if (typeof price === 'number') {
    if (!Number.isFinite(price) || price < 0) throw new TypeError(`nortap: invalid price ${price}`)
    return price.toFixed(6).replace(/\.?0+$/, '') || '0'
  }
  const p = price.trim().replace(/^\$/, '')
  if (!/^\d+(\.\d+)?$/.test(p)) throw new TypeError(`nortap: invalid price "${price}" (use USD like "0.001")`)
  return p
}

const isZero = (p: string) => Number(p) === 0

function problem(status: number, title: string, detail: string) {
  return new Response(JSON.stringify({ type: 'about:blank', title, status, detail }), {
    status,
    headers: { 'content-type': 'application/problem+json', 'cache-control': 'no-store' },
  })
}

export type Nortap = {
  /** Decide what to do with a request. Adapters call this. */
  evaluate(request: Request): Promise<Decision>
  /** Wrap a fetch-style handler: humans and free reads go straight through, agents pay first. */
  handle(request: Request, next: (request: Request) => Response | Promise<Response>): Promise<Response>
  /** The underlying mppx instance (built on first use). */
  mppx(): Promise<ReturnType<typeof Mppx.create>>
  /** Labels of the configured payment options, e.g. `['tempo', 'evm:base-sepolia']`. */
  payments(): Promise<string[]>
}

/** Creates a framework-agnostic nortap gate. */
export function createNortap(config: NortapConfig): Nortap {
  if (!config || !config.payments?.length)
    throw new TypeError('nortap: pass at least one payment option in `payments`, e.g. `[tempo({ recipient })]`.')

  // Config problems (often a missing env var) must never take the site down for humans:
  // they are reported on agent requests only.
  let configError: unknown
  let defaultPrice = DEFAULT_PRICE
  let routes: { pattern: RegExp; price: string }[] = []
  try {
    defaultPrice = normalizePrice(config.price ?? DEFAULT_PRICE)
    routes = Object.entries(config.routes ?? {}).map(([glob, price]) => ({
      pattern: toPattern(glob),
      price: price === false ? '0' : normalizePrice(price),
    }))
  } catch (error) {
    configError = error
  }
  const free = [...(config.defaultFree === false ? [] : DEFAULT_FREE_PATHS), ...(config.free ?? [])].map(toPattern)
  const chargedMethods = new Set((config.methods ?? ['GET']).map((m) => m.toUpperCase()))
  const agentsConfig = config.agents ?? {}
  const detect = createDetector(agentsConfig)
  const matchAllowed = createUserAgentMatcher({ tokens: agentsConfig.allow ?? DEFAULT_ALLOWED_AGENTS })
  const matchBlocked = createUserAgentMatcher({ tokens: agentsConfig.block ?? [] })
  const onError = config.onError ?? 'deny'
  let lastError: string | undefined

  let instance: Promise<{ mppx: ReturnType<typeof Mppx.create>; labels: string[] }> | undefined
  const init = () => {
    instance ??= (async () => {
      const secretKey =
        config.secretKey ?? (typeof process !== 'undefined' ? process.env?.MPP_SECRET_KEY : undefined)
      if (!secretKey)
        throw new TypeError(
          'nortap: set MPP_SECRET_KEY (at least 32 random bytes, e.g. `openssl rand -base64 32`) or pass `secretKey`.',
        )
      // mppx refuses to guess a replay store in production. For page reads nortap defaults to a
      // per-instance store: the worst case is one paid credential re-reading the same page on
      // another instance before its Challenge expires (5 min). Pass `store` for strict protection.
      let store = config.store
      if (!store) {
        store = Store.memory()
        if (typeof process !== 'undefined' && process.env?.NODE_ENV === 'production')
          console.warn(
            '[nortap] no `store` configured; using a per-instance replay store. Pass a shared Store (redis/upstash/cloudflare) for strict replay protection across instances.',
          )
      }
      const { methods, labels } = await buildPayments(config.payments, { store })
      const mppx = Mppx.create({
        methods: methods as never,
        secretKey,
        ...(config.realm ? { realm: config.realm } : {}),
      })
      return { mppx, labels }
    })()
    // Let a later request retry if initialization failed (e.g. facilitator briefly unreachable).
    instance.catch(() => {
      instance = undefined
    })
    return instance
  }

  const priceFor = (pathname: string) => routes.find((r) => r.pattern.test(pathname))?.price ?? defaultPrice

  const emit = (decision: Decision, request: Request) => {
    try {
      config.onDecision?.(decision, request)
    } catch {}
    return decision
  }

  async function evaluate(request: Request): Promise<Decision> {
    const url = new URL(request.url)
    const paying = hasPaymentCredential(request.headers)

    if (!chargedMethods.has(request.method.toUpperCase()) && !paying)
      return emit({ action: 'pass', reason: 'method' }, request)
    if (free.some((p) => p.test(url.pathname))) return emit({ action: 'pass', reason: 'free-path' }, request)

    let agent: AgentMatch | undefined
    const custom = agentsConfig.detect?.(request)
    if (custom === true) agent = { signal: 'custom' }
    else if (custom === undefined) agent = detect(request)
    if (custom === false && paying) agent = detect(request)
    if (!agent) return emit({ action: 'pass', reason: 'human' }, request)

    const ua = request.headers.get('user-agent') ?? ''
    if (matchBlocked(ua))
      return emit(
        { action: 'block', agent, response: problem(403, 'Forbidden', 'This site does not serve this agent.') },
        request,
      )
    if (!paying && matchAllowed(ua)) return emit({ action: 'pass', reason: 'allowed-agent', agent }, request)

    const price = priceFor(url.pathname)
    if (!configError && isZero(price)) return emit({ action: 'pass', reason: 'free-route', agent }, request)

    try {
      if (configError) throw configError
      const { mppx } = await init()
      const context: PriceContext = { request, url, agent }
      const description =
        typeof config.description === 'function'
          ? config.description(context)
          : (config.description ?? `Read ${url.host}${url.pathname}`)
      const charge = (mppx as unknown as { charge: ChargeIntent }).charge
      const result = await charge({
        amount: price,
        description,
        // Bind each Challenge to this page so a credential for one page can't be spent on another.
        scope: `${request.method.toUpperCase()} ${url.pathname}`,
      })(request)

      if (result.status === 402 && 'challenge' in result) {
        return emit({ action: 'challenge', agent, price, response: result.challenge }, request)
      }
      if ('withReceipt' in result) {
        const receipt = await result.withReceipt(new Response(null, { status: 200 }))
        const headers = new Headers()
        for (const name of RECEIPT_HEADERS) {
          const value = receipt.headers.get(name)
          if (value) headers.set(name, value)
        }
        return emit({ action: 'paid', agent, price, headers }, request)
      }
      // Identity rejections (401/403/503) come back as a ready-made response.
      return emit({ action: 'block', agent, response: result.challenge }, request)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message !== lastError) console.error('[nortap] payment processing failed:', message)
      lastError = message
      if (onError === 'allow') return emit({ action: 'pass', reason: 'error-allowed', agent }, request)
      return emit(
        {
          action: 'error',
          agent,
          error,
          response: problem(503, 'Service Unavailable', 'Payment processing is temporarily unavailable.'),
        },
        request,
      )
    }
  }

  return {
    evaluate,
    async handle(request, next) {
      const decision = await evaluate(request)
      switch (decision.action) {
        case 'pass':
          return next(request)
        case 'paid': {
          const response = await next(request)
          return withHeaders(response, decision.headers)
        }
        default:
          return decision.response
      }
    },
    mppx: async () => (await init()).mppx,
    payments: async () => (await init()).labels,
  }
}

/** Returns `response` with `headers` set, copying it if its headers are immutable. */
export function withHeaders(response: Response, headers: Headers): Response {
  try {
    headers.forEach((value, name) => response.headers.set(name, value))
    return response
  } catch {
    const copy = new Response(response.body, response)
    headers.forEach((value, name) => copy.headers.set(name, value))
    return copy
  }
}
