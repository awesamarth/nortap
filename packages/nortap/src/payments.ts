import type { Method } from 'mppx'
import { evm as mppxEvm, Store, tempo as mppxTempo } from 'mppx/server'

type Address = `0x${string}`

/** Any server payment method accepted by `Mppx.create` (a method or a grouped method array). */
export type MppxMethod = Method.AnyServer | readonly Method.AnyServer[]

export type PaymentContext = {
  /** Shared replay-protection store from the nortap config, if any. */
  store?: Store.AtomicStore | undefined
}

/** A lazily built payment option. Created by `tempo()`, `base()`, `tempoFacilitator()`, … */
export type NortapPayment = {
  readonly kind: 'nortap.payment'
  /** Human-readable label, e.g. `"tempo"`, `"evm:base-sepolia"`. */
  readonly label: string
  /**
   * Settlement rail. Two payments on the same rail (e.g. `base()` and `tempoFacilitator()`,
   * both USDC on Base) would make x402 credentials ambiguous, so nortap rejects that config.
   */
  readonly rail: string
  build(context: PaymentContext): MppxMethod | Promise<MppxMethod>
}

/** What you can pass in `payments`: a nortap helper or any raw mppx server method. */
export type PaymentInput = NortapPayment | MppxMethod

function assertAddress(helper: string, field: string, value: unknown): asserts value is Address {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(value))
    throw new TypeError(
      `nortap: ${helper} needs a valid 0x address in \`${field}\`, got ${value === undefined ? 'undefined (is the env var set?)' : JSON.stringify(value)}.`,
    )
}

export const isNortapPayment = (p: unknown): p is NortapPayment =>
  typeof p === 'object' && p !== null && (p as NortapPayment).kind === 'nortap.payment'

// ---------------------------------------------------------------------------
// Tempo (MPP `tempo/charge`)
// ---------------------------------------------------------------------------

type TempoChargeParameters = NonNullable<Parameters<typeof mppxTempo.charge>[0]>

export type TempoOptions = Omit<TempoChargeParameters, 'recipient'> & {
  /** Tempo address that receives payments. */
  recipient: Address | string
}

/**
 * Accept MPP payments on Tempo (`method="tempo"`). Defaults to OUSD with USDC.e as a fallback on
 * mainnet, or pathUSD with `testnet: true`.
 *
 * Every other `tempo.charge()` option from mppx (currencies, feePayer, store, …) passes through.
 * See https://mpp.dev/sdk/typescript/server/Method.tempo.charge
 */
export function tempo(options: TempoOptions): NortapPayment {
  return {
    kind: 'nortap.payment',
    label: options.testnet ? 'tempo:testnet' : 'tempo',
    rail: `tempo:${options.chainId ?? (options.testnet ? 42431 : 4217)}`,
    build: ({ store }) => {
      assertAddress('tempo()', 'recipient', options?.recipient)
      return mppxTempo.charge({
        ...(store ? { store } : {}),
        ...options,
      } as never) as MppxMethod
    },
  }
}

// ---------------------------------------------------------------------------
// EVM chains (MPP `evm/charge` + inline x402 `exact`)
// ---------------------------------------------------------------------------

type EvmChargeParameters = Parameters<typeof mppxEvm.charge>[0]
type X402Options = NonNullable<EvmChargeParameters['x402']>

export type EvmChainOptions = {
  /** Address that receives USDC on this chain. */
  recipient: Address | string
  /**
   * x402 facilitator that verifies and settles EIP-3009 payments, e.g.
   * `https://x402.org/facilitator` (testnets) or a mainnet facilitator such as Coinbase CDP.
   * See https://docs.x402.org/dev-tools/facilitators
   */
  facilitator?: X402Options['facilitator']
  /** Auth headers for the facilitator (e.g. API keys). */
  facilitatorHeaders?: X402Options['headers']
  /**
   * `'resource'` (nortap default) accepts standard x402 clients such as `@x402/fetch`.
   * `'required'` only accepts clients that implement the mppx route-binding extension.
   */
  routeBinding?: X402Options['routeBinding']
  /** Extra fields for every x402 payment requirement. */
  extra?: X402Options['extra']
}

type KnownEvmChain = 'base' | 'base-sepolia' | 'celo' | 'celo-sepolia'

const evmChains = {
  base: { asset: () => mppxEvm.assets.base.USDC, chainId: 8453, facilitator: undefined },
  'base-sepolia': {
    asset: () => mppxEvm.assets.baseSepolia.USDC,
    chainId: 84532,
    facilitator: 'https://x402.org/facilitator',
  },
  celo: { asset: () => mppxEvm.assets.celo.USDC, chainId: 42220, facilitator: undefined },
  'celo-sepolia': { asset: () => mppxEvm.assets.celoSepolia.USDC, chainId: 11142220, facilitator: undefined },
} as const satisfies Record<KnownEvmChain, { asset: () => unknown; chainId: number; facilitator: string | undefined }>

function evmChain(chain: KnownEvmChain, options: EvmChainOptions): NortapPayment {
  const info = evmChains[chain]
  return {
    kind: 'nortap.payment',
    label: `evm:${chain}`,
    rail: `evm:${info.chainId}`,
    build: () => {
      assertAddress(`${chain}()`, 'recipient', options?.recipient)
      const facilitator = options.facilitator ?? info.facilitator
      if (!facilitator)
        throw new TypeError(
          `nortap: ${chain}() needs an x402 \`facilitator\` to settle payments. ` +
            `Use a facilitator from https://docs.x402.org/dev-tools/facilitators` +
            (chain === 'base' ? ', or use tempoFacilitator() to take USDC on Base and get paid on Tempo.' : '.'),
        )
      return mppxEvm.charge({
        currency: info.asset(),
        recipient: options.recipient as Address,
        x402: {
          facilitator,
          routeBinding: options.routeBinding ?? 'resource',
          ...(options.facilitatorHeaders ? { headers: options.facilitatorHeaders } : {}),
          ...(options.extra ? { extra: options.extra } : {}),
        },
      } as EvmChargeParameters) as MppxMethod
    },
  }
}

/** USDC on Base mainnet over MPP `evm/charge` and x402 `exact`. Needs a mainnet x402 facilitator. */
export const base = (options: EvmChainOptions) => evmChain('base', options)
/** USDC on Base Sepolia. Uses the public `https://x402.org/facilitator` by default. */
export const baseSepolia = (options: EvmChainOptions) => evmChain('base-sepolia', options)
/** USDC on Celo mainnet. Needs an x402 facilitator that supports Celo. */
export const celo = (options: EvmChainOptions) => evmChain('celo', options)
/** USDC on Celo Sepolia. Needs an x402 facilitator that supports Celo Sepolia. */
export const celoSepolia = (options: EvmChainOptions) => evmChain('celo-sepolia', options)

/**
 * Any EIP-3009 token on any EVM chain, with the full mppx `evm.charge()` options.
 * See https://mpp.dev/sdk/typescript/server/Method.evm.charge
 */
export function evm(options: EvmChargeParameters & { label?: string }): NortapPayment {
  const { label, ...rest } = options
  const chainId =
    (rest as { chainId?: number }).chainId ??
    (rest.currency as { chainId?: number } | undefined)?.chainId ??
    'custom'
  return {
    kind: 'nortap.payment',
    label: label ?? `evm:${chainId}`,
    rail: `evm:${chainId}:${String((rest.currency as { address?: string })?.address ?? rest.currency)}`,
    build: () => mppxEvm.charge(rest as EvmChargeParameters) as MppxMethod,
  }
}

// ---------------------------------------------------------------------------
// Tempo x402 facilitator: buyers pay USDC on Base, you receive OUSD on Tempo
// ---------------------------------------------------------------------------

export type TempoFacilitatorOptions = {
  /** Tempo API key with the `mpp:write` scope. Default: `TEMPO_API_KEY`. */
  apiKey?: string
  /** Tempo address that receives OUSD. Default: `TEMPO_PAYOUT_ADDRESS`. */
  payoutAddress?: Address | string
  /** Use the sandbox (Base Sepolia USDC in, Moderato OUSD out). */
  testnet?: boolean
  /** Override the facilitator URL. */
  url?: string
}

const env = (name: string): string | undefined =>
  typeof process !== 'undefined' ? process.env?.[name] || undefined : undefined

/**
 * Accept x402 (and MPP `evm/charge`) payments in USDC on Base, settled through Tempo's x402
 * facilitator, which pays you OUSD on Tempo a few minutes later.
 * See https://mpp.dev/guides/use-mpp-with-x402#get-paid-on-tempo-with-the-tempo-facilitator
 */
export function tempoFacilitator(options: TempoFacilitatorOptions = {}): NortapPayment {
  const testnet = options.testnet ?? false
  const url =
    options.url ?? (testnet ? 'https://api.tempo-dev.workers.dev/v1/x402' : 'https://api.tempo.xyz/v1/x402')
  const network = testnet ? 'eip155:84532' : 'eip155:8453'
  return {
    kind: 'nortap.payment',
    label: testnet ? 'tempo-facilitator:testnet' : 'tempo-facilitator',
    rail: `evm:${testnet ? 84532 : 8453}`,
    async build() {
      const apiKey = options.apiKey ?? env('TEMPO_API_KEY')
      const payoutAddress = options.payoutAddress ?? env('TEMPO_PAYOUT_ADDRESS')
      if (!apiKey) throw new TypeError('nortap: tempoFacilitator() needs `apiKey` or TEMPO_API_KEY.')
      assertAddress('tempoFacilitator()', 'payoutAddress (or TEMPO_PAYOUT_ADDRESS)', payoutAddress)
      // Buyers sign transfers to Tempo's deposit address, published at GET /supported.
      const recipient = await mppxEvm.facilitatorPayTo(url, { network })
      return mppxEvm.charge({
        currency: testnet ? mppxEvm.assets.baseSepolia.USDC : mppxEvm.assets.base.USDC,
        recipient,
        x402: {
          extra: { tempoSettlement: payoutAddress },
          facilitator: url,
          headers: { 'tempo-api-key': apiKey },
          routeBinding: 'resource',
        },
      }) as MppxMethod
    },
  }
}

/** Resolves `payments` into mppx methods and rejects ambiguous configs. */
export async function buildPayments(
  inputs: readonly PaymentInput[],
  context: PaymentContext,
): Promise<{ methods: Method.AnyServer[]; labels: string[] }> {
  if (!inputs?.length) throw new TypeError('nortap: `payments` needs at least one payment option.')
  const rails = new Map<string, string>()
  const methods: Method.AnyServer[] = []
  const labels: string[] = []
  for (const input of inputs) {
    if (isNortapPayment(input)) {
      const clash = rails.get(input.rail)
      if (clash)
        throw new TypeError(
          `nortap: \`${input.label}\` and \`${clash}\` settle on the same rail (${input.rail}). Pick one.`,
        )
      rails.set(input.rail, input.label)
      const built = await input.build(context)
      methods.push(...(Array.isArray(built) ? built : [built as Method.AnyServer]))
      labels.push(input.label)
    } else {
      const list = (Array.isArray(input) ? input : [input]) as Method.AnyServer[]
      methods.push(...list)
      labels.push(...list.map((m) => `${m.name}/${m.intent}`))
    }
  }
  return { methods, labels }
}
