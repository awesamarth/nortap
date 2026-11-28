import { baseSepolia, tempo, type NortapConfig } from 'nortap'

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
    tempo({ recipient, testnet }),
    // Base Sepolia only on testnet. On mainnet, add tempoFacilitator() (needs TEMPO_API_KEY) for USDC on Base.
    ...(testnet ? [baseSepolia({ recipient })] : []),
  ],
  // Per-path prices; `false` makes a path free for agents.
  // routes: { '/blog/*': '0.002', '/pricing': false },
  // Shared replay store for multi-instance deployments (see Store in mppx/server).
  // store: Store.redis(client),
}
