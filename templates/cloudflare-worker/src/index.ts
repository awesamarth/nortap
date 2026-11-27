import { baseSepolia, type NortapConfig, tempo, withNortap } from 'nortap'

type Env = {
  MPP_SECRET_KEY: string
  NORTAP_RECIPIENT: string
  NORTAP_TESTNET?: string
  NORTAP_PRICE?: string
  /** Forward to this origin instead of the request's own URL (e.g. when running on a workers.dev URL). */
  ORIGIN_URL?: string
}

const config = (env: Env): NortapConfig => {
  const testnet = env.NORTAP_TESTNET === 'true'
  return {
    secretKey: env.MPP_SECRET_KEY,
    price: env.NORTAP_PRICE ?? '0.001',
    payments: [
      tempo({ recipient: env.NORTAP_RECIPIENT, testnet }),
      ...(testnet ? [baseSepolia({ recipient: env.NORTAP_RECIPIENT })] : []),
    ],
  }
}

/** Humans and paid agents reach the origin; everyone else gets the nortap decision. */
const origin = (request: Request, env: Env) => {
  if (!env.ORIGIN_URL) return fetch(request)
  const url = new URL(request.url)
  const target = new URL(url.pathname + url.search, env.ORIGIN_URL)
  return fetch(new Request(target, request))
}

export default {
  fetch: withNortap(config, origin),
}
