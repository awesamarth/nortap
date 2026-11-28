import { baseSepolia, tempo, type NortapConfig } from 'nortap'

const USDC_E = '0x20C000000000000000000000b9537d11c60E8b50' // USDC.e on Tempo mainnet
const OUSD = '0x20c0000000000000000000006a37DA5C996874BE' // OUSD on Tempo mainnet

const recipient = process.env.NORTAP_RECIPIENT!
const testnet = process.env.NORTAP_TESTNET === 'true'

/**
 * nortap: AI agents pay to read this site, humans read for free.
 * Docs: node_modules/nortap/README.md, agent skill: node_modules/nortap/skills/nortap/SKILL.md
 */
export const nortapConfig: NortapConfig = {
  // USD per page read.
  price: '0.001',
  // Where agents can pay. Every option appears in the 402.
  payments: [
    // USDC.e first: some clients (e.g. AgentCash) only pay USDC.e and only try the first Tempo offer.
    tempo({ recipient, testnet, ...(testnet ? {} : { currencies: [USDC_E, OUSD] }) }),
    // Base Sepolia only on testnet. On mainnet, add tempoFacilitator() (needs TEMPO_API_KEY) for USDC on Base.
    ...(testnet ? [baseSepolia({ recipient })] : []),
  ],
  // Per-path prices; `false` makes a path free for agents.
  // routes: { '/blog/*': '0.002', '/pricing': false },
  // Shared replay store for multi-instance deployments (see Store in mppx/server).
  // store: Store.redis(client),
}
