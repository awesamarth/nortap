# Payment options

`payments` is an ordered list. The `402` offers every option, and the agent's client picks one it
supports. One price applies to every option. Every helper returns an mppx server method built on
first use, and raw mppx methods are accepted too.

```ts
import { base, baseSepolia, celo, celoSepolia, evm, tempo, tempoFacilitator } from 'nortap'
```

## tempo({ recipient, testnet?, currencies?, store?, … })

MPP `tempo/charge` (Tempo's own protocol). Mainnet offers OUSD first and USDC.e as a fallback;
`testnet: true` offers pathUSD on chain 42431. Every other option of mppx's `tempo.charge()`
passes through (`currencies`, `feePayer`, `waitForConfirmation`, …).
Docs: https://mpp.dev/payment-methods/tempo/charge

## tempoFacilitator({ apiKey?, payoutAddress?, testnet? })

Agents pay **USDC on Base** with standard x402 (or MPP `evm/charge`), and Tempo's x402
facilitator pays the site **OUSD on Tempo** a few minutes later. Reads `TEMPO_API_KEY` (create a
Tempo API key with the `mpp:write` scope) and `TEMPO_PAYOUT_ADDRESS` from the environment if not
passed. `testnet: true` uses the sandbox (Base Sepolia USDC in, Moderato OUSD out). Buyers pay
Tempo's deposit address, so Tempo briefly holds the funds before the payout.
Docs: https://mpp.dev/guides/use-mpp-with-x402#get-paid-on-tempo-with-the-tempo-facilitator

## baseSepolia / base / celo / celoSepolia({ recipient, facilitator?, facilitatorHeaders?, routeBinding? })

USDC through MPP `evm/charge` plus an inline x402 `exact` offer. Settlement goes through an x402
facilitator:

- `baseSepolia` defaults to `https://x402.org/facilitator`.
- The others need `facilitator` (mainnet facilitators usually need auth via `facilitatorHeaders`).
  List: https://docs.x402.org/dev-tools/facilitators

`routeBinding` defaults to `'resource'` so standard x402 clients (`@x402/fetch`, …) can pay.

## evm({ currency, recipient, chainId?, x402: {...}, … })

Full mppx `evm.charge()` options for any EIP-3009 token on any EVM chain.
Docs: https://mpp.dev/sdk/typescript/server/Method.evm.charge

## Other MPP methods

Pass the method object directly. For example, Solana:

```ts
import { solana } from '@solana/mpp/server'
payments: [
  tempo({ recipient }),
  // USDC on Solana; see https://mpp.dev/payment-methods/solana for network values and options
  solana.charge({ recipient: 'So1…', currency: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6, network: 'devnet' }),
]
```

nortap hasn't tested third-party methods end to end. Confirm the `402` lists them with `nortap check`.

The full list is at https://mpp.dev/payment-methods (Stripe, Lightning, Solana, Stellar, XRPL,
Monad, NEAR Intents, RedotPay, …). nortap passes its `price` in USD as `amount`, so use methods
whose amount is in a USD stablecoin. Methods priced in other units (sats, SOL) need their own
amount: build the gate with `createNortap` and compose by hand (https://mpp.dev/sdk/typescript/server/Mppx.compose).
Stripe card payments have a $0.50 minimum, so they don't suit per-page prices.

## Amounts

`price: '0.001'` means $0.001. mppx encodes it in token base units in the challenge (`1000` for a
6-decimal stablecoin). Small amounts can be uneconomical on some rails: check each method's
minimums and fees.
