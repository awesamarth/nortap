import { knownAgents } from './data/agents.js'

/** Why a request was classified as coming from an AI agent. */
export type AgentSignal =
  /** The User-Agent contains a known agent token. */
  | 'user-agent'
  /** The request already carries an MPP or x402 payment credential. */
  | 'payment-credential'
  /** The client advertised MPP payment support with `Accept-Payment`. */
  | 'accept-payment'
  /** The request is signed with Web Bot Auth (`Signature-Agent` header). */
  | 'signature-agent'
  /** A paying client identified itself with `X-Client-Id` or `X-Wallet-Address` (e.g. AgentCash). */
  | 'client-header'
  /** A custom `agents.detect` function said so. */
  | 'custom'

export type AgentMatch = {
  signal: AgentSignal
  /** The matched User-Agent token, when `signal` is `'user-agent'`. */
  token?: string
  /** Operator from the bundled list, when known. */
  operator?: string
  /** Category from the bundled list, when known. */
  category?: string
}

export type DetectOptions = {
  /** Extra User-Agent tokens to treat as agents. */
  include?: readonly string[]
  /** Tokens to drop from the bundled list entirely (they are then treated like humans). */
  exclude?: readonly string[]
  /**
   * Replace the bundled list with your own tokens.
   * Default: the bundled ai-robots-txt list.
   */
  tokens?: readonly string[]
  /**
   * Treat requests carrying MPP/x402 headers (`Authorization: Payment`, `Payment-Authorization`,
   * `PAYMENT-SIGNATURE`, `Accept-Payment`), Web Bot Auth `Signature-Agent`, or a paying client's
   * `X-Wallet-Address` / known `X-Client-Id` (e.g. `agentcash@0.17.1`) as agents.
   * Default: `true`.
   */
  protocolSignals?: boolean
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Builds a matcher that finds a known agent token in a User-Agent string.
 *
 * Tokens match case-insensitively and only on token boundaries, so `Code` matches
 * `Code/1.0` but not `VSCodeHelper`, and `Muse` does not match `Museum`.
 */
export function createUserAgentMatcher(options: Pick<DetectOptions, 'include' | 'exclude' | 'tokens'> = {}) {
  const exclude = new Set((options.exclude ?? []).map((t) => t.toLowerCase()))
  const meta = new Map(knownAgents.map((a) => [a.token.toLowerCase(), a]))
  const base = options.tokens ?? knownAgents.map((a) => a.token)
  const tokens = [...new Set([...base, ...(options.include ?? [])].map((t) => t.trim()).filter(Boolean))]
    .filter((t) => !exclude.has(t.toLowerCase()))
    // Longest first so `Claude-SearchBot` wins over a shorter overlapping token.
    .sort((a, b) => b.length - a.length)

  if (tokens.length === 0) return (_ua: string): AgentMatch | undefined => undefined

  const pattern = new RegExp(`(?:^|[^a-z0-9])(${tokens.map(escape).join('|')})(?![a-z0-9])`, 'i')

  return (userAgent: string): AgentMatch | undefined => {
    if (!userAgent) return undefined
    const m = pattern.exec(userAgent)
    if (!m?.[1]) return undefined
    const known = meta.get(m[1].toLowerCase())
    return {
      signal: 'user-agent',
      token: known?.token ?? m[1],
      ...(known ? { operator: known.operator, category: known.category } : {}),
    }
  }
}

/** True when the request already carries an MPP or x402 payment credential. */
export function hasPaymentCredential(headers: Headers): boolean {
  const auth = headers.get('authorization')
  if (auth && /^\s*payment\s/i.test(auth)) return true
  if (headers.has('payment-authorization')) return true
  if (headers.has('payment-signature')) return true
  return false
}

/**
 * Creates the agent detector used by nortap. Assumes agents act in good faith and
 * identify themselves; it does not try to catch disguised scrapers.
 */
export function createDetector(options: DetectOptions = {}) {
  const matchUserAgent = createUserAgentMatcher(options)
  const protocolSignals = options.protocolSignals ?? true

  return (request: Request): AgentMatch | undefined => {
    const headers = request.headers
    if (protocolSignals && hasPaymentCredential(headers)) {
      const ua = matchUserAgent(headers.get('user-agent') ?? '')
      return { ...ua, signal: 'payment-credential' }
    }
    const ua = matchUserAgent(headers.get('user-agent') ?? '')
    if (ua) return ua
    if (!protocolSignals) return undefined
    if (headers.has('accept-payment')) return { signal: 'accept-payment' }
    if (headers.has('signature-agent')) return { signal: 'signature-agent' }
    // Some paying clients send a generic User-Agent (e.g. `node`) but name themselves in X-Client-Id.
    const client = matchUserAgent(headers.get('x-client-id') ?? '')
    if (client) return { ...client, signal: 'client-header' }
    if (headers.has('x-wallet-address') || headers.has('x-solana-wallet-address')) return { signal: 'client-header' }
    return undefined
  }
}
