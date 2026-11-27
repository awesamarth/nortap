#!/usr/bin/env node
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { parseArgs } from 'node:util'

const HELP = `nortap — charge AI agents (not humans) to read your site

Usage
  nortap init  [options]   Add nortap to the project in the current directory
  nortap check <url>       Check that agents get 402 and humans get through (never pays)

init options
  --framework <name>    next | hono | express | fetch (default: detected from package.json)
  --payments <list>     Comma-separated: tempo, base, base-sepolia, celo, celo-sepolia,
                        tempo-facilitator (default: tempo,base-sepolia with --testnet, else tempo)
  --recipient <0x…>     Address that receives payments (written to NORTAP_RECIPIENT)
  --price <usd>         Price per page read (default: 0.001)
  --testnet             Use Tempo testnet / Base Sepolia (default: mainnet)
  --dir <path>          Project directory (default: .)
  --force               Overwrite files nortap would create
  --json                Machine-readable output

check options
  --agent <ua>          Agent User-Agent to test with (default: Claude-User/1.0)
  --human <ua>          Human User-Agent to test with (default: a desktop Chrome UA)
  --json                Machine-readable output
`

const HUMAN_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36'

type Framework = 'next' | 'hono' | 'express' | 'fetch'
const PAYMENT_HELPERS: Record<string, string> = {
  tempo: 'tempo',
  base: 'base',
  'base-sepolia': 'baseSepolia',
  celo: 'celo',
  'celo-sepolia': 'celoSepolia',
  'tempo-facilitator': 'tempoFacilitator',
}

function fail(message: string, json?: boolean): never {
  if (json) console.log(JSON.stringify({ ok: false, error: message }))
  else console.error(`nortap: ${message}`)
  process.exit(1)
}

// ---------------------------------------------------------------------------
// check
// ---------------------------------------------------------------------------

function decodeOffers(res: Response) {
  const offers: {
    protocol: 'mpp' | 'x402'
    method: string
    intent?: string
    amount?: string
    currency?: string
    network?: string
  }[] = []
  const www = res.headers.get('www-authenticate') ?? ''
  for (const m of www.matchAll(/Payment\s+([^]*?)(?=,\s*Payment\s|$)/g)) {
    const params = m[1] ?? ''
    const method = /method="([^"]+)"/.exec(params)?.[1] ?? '?'
    const intent = /intent="([^"]+)"/.exec(params)?.[1]
    let amount: string | undefined
    let network: string | undefined
    let currency: string | undefined
    const request = /request="([^"]+)"/.exec(params)?.[1]
    if (request) {
      try {
        const r = JSON.parse(Buffer.from(request, 'base64url').toString())
        amount = r.amount
        currency = typeof r.currency === 'string' ? r.currency : undefined
        network = r.methodDetails?.chainId ? `chain ${r.methodDetails.chainId}` : undefined
      } catch {}
    }
    offers.push({
      protocol: 'mpp',
      method,
      ...(intent ? { intent } : {}),
      ...(amount ? { amount } : {}),
      ...(currency ? { currency } : {}),
      ...(network ? { network } : {}),
    })
  }
  const x402 = res.headers.get('payment-required')
  if (x402) {
    try {
      const p = JSON.parse(Buffer.from(x402, 'base64').toString())
      for (const a of p.accepts ?? [])
        offers.push({ protocol: 'x402', method: a.scheme, amount: a.amount, currency: a.asset, network: a.network })
    } catch {}
  }
  return offers
}

async function check(url: string, opts: { agent?: string; human?: string; json?: boolean }) {
  if (!url) fail('usage: nortap check <url>', opts.json)
  const target = /^https?:\/\//.test(url) ? url : `http://${url}`
  const agentUA = opts.agent ?? 'Claude-User/1.0'
  const humanUA = opts.human ?? HUMAN_UA
  const get = (ua: string) => fetch(target, { headers: { 'user-agent': ua }, redirect: 'manual' })
  let human: Response, agent: Response
  try {
    ;[human, agent] = await Promise.all([get(humanUA), get(agentUA)])
  } catch (e) {
    fail(`could not reach ${target}: ${e instanceof Error ? e.message : e}`, opts.json)
  }
  const offers = decodeOffers(agent)
  const ok = human.status !== 402 && agent.status === 402 && offers.length > 0
  const result = {
    ok,
    url: target,
    human: { userAgent: humanUA, status: human.status },
    agent: { userAgent: agentUA, status: agent.status, offers },
  }
  if (opts.json) console.log(JSON.stringify(result, null, 2))
  else {
    console.log(`${target}`)
    console.log(`  human  ${human.status}  (${humanUA.slice(0, 40)}…)`)
    console.log(`  agent  ${agent.status}  (${agentUA})`)
    for (const o of offers)
      console.log(
        `         ${o.protocol.padEnd(4)} ${`${o.method}${o.intent ? `/${o.intent}` : ''}`.padEnd(13)} amount=${o.amount ?? '?'} (base units)  ${o.network ?? ''}  ${o.currency ? `token ${o.currency.slice(0, 10)}…` : ''}`,
      )
    console.log(ok ? '\n✓ agents are asked to pay, humans get through' : '\n✗ expected: human ≠ 402, agent = 402 with offers')
  }
  process.exit(ok ? 0 : 1)
}

// ---------------------------------------------------------------------------
// init
// ---------------------------------------------------------------------------

function detectFramework(dir: string): Framework {
  const pkgPath = join(dir, 'package.json')
  if (!existsSync(pkgPath)) return 'fetch'
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  if (deps.next) return 'next'
  if (deps.hono) return 'hono'
  if (deps.express) return 'express'
  return 'fetch'
}

function packageManager(dir: string) {
  if (existsSync(join(dir, 'bun.lock')) || existsSync(join(dir, 'bun.lockb'))) return 'bun add'
  if (existsSync(join(dir, 'pnpm-lock.yaml'))) return 'pnpm add'
  if (existsSync(join(dir, 'yarn.lock'))) return 'yarn add'
  return 'npm install'
}

function configFile(payments: string[], price: string) {
  const helpers = payments.map((p) => PAYMENT_HELPERS[p]!)
  const lines = payments.map((p) => {
    switch (p) {
      case 'tempo':
        return '    tempo({ recipient, testnet }),'
      case 'tempo-facilitator':
        return '    // USDC on Base in, OUSD on Tempo out. Needs TEMPO_API_KEY and TEMPO_PAYOUT_ADDRESS.\n    tempoFacilitator({ testnet }),'
      case 'base-sepolia':
        return '    baseSepolia({ recipient }), // uses https://x402.org/facilitator'
      case 'celo-sepolia':
      case 'celo':
      case 'base':
        return `    ${PAYMENT_HELPERS[p]}({ recipient, facilitator: process.env.NORTAP_X402_FACILITATOR! }),`
      default:
        return ''
    }
  })
  return `import { ${[...new Set(helpers)].sort().join(', ')}, type NortapConfig } from 'nortap'

const recipient = process.env.NORTAP_RECIPIENT!
const testnet = process.env.NORTAP_TESTNET === 'true'

/**
 * nortap: AI agents pay to read this site, humans read for free.
 * Docs: node_modules/nortap/README.md, agent skill: node_modules/nortap/skills/nortap/SKILL.md
 */
export const nortapConfig: NortapConfig = {
  // USD per page read.
  price: '${price}',
  // Where agents can pay. Every option appears in the 402.
  payments: [
${lines.join('\n')}
  ],
  // Per-path prices; \`false\` makes a path free for agents.
  // routes: { '/blog/*': '0.002', '/pricing': false },
  // Shared replay store for multi-instance deployments: import { Store } from 'nortap'
  // store: Store.redis(client),
}
`
}

const ENTRY: Record<Framework, { file: (dir: string) => string; code: string; snippet?: string }> = {
  next: {
    file: (dir) => (existsSync(join(dir, 'src', 'app')) ? join('src', 'proxy.ts') : 'proxy.ts'),
    code: `import { nortap } from 'nortap/next'
import { nortapConfig } from './nortap.config'

export default nortap(nortapConfig)

export const config = {
  // Skip Next.js internals and static assets.
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
`,
  },
  hono: {
    file: () => '',
    code: '',
    snippet: `import { nortap } from 'nortap/hono'
import { nortapConfig } from './nortap.config'

app.use('*', nortap(nortapConfig)) // before your routes`,
  },
  express: {
    file: () => '',
    code: '',
    snippet: `import { nortap } from 'nortap/express'
import { nortapConfig } from './nortap.config'

app.use(nortap(nortapConfig)) // before your routes and static middleware`,
  },
  fetch: {
    file: () => '',
    code: '',
    snippet: `import { withNortap } from 'nortap'
import { nortapConfig } from './nortap.config'

export default { fetch: withNortap(nortapConfig, yourHandler) } // or Bun.serve({ fetch: withNortap(...) })`,
  },
}

function upsertEnv(path: string, values: Record<string, string>) {
  const current = existsSync(path) ? readFileSync(path, 'utf8') : ''
  const added: string[] = []
  for (const [k, v] of Object.entries(values)) {
    if (new RegExp(`^${k}=`, 'm').test(current)) continue
    added.push(`${k}=${v}`)
  }
  if (added.length) appendFileSync(path, `${current && !current.endsWith('\n') ? '\n' : ''}${added.join('\n')}\n`)
  return added.map((l) => l.split('=')[0]!)
}

function init(opts: {
  framework?: string
  payments?: string
  recipient?: string
  price?: string
  testnet?: boolean
  dir?: string
  force?: boolean
  json?: boolean
}) {
  const dir = opts.dir ?? process.cwd()
  const framework = (opts.framework ?? detectFramework(dir)) as Framework
  if (!ENTRY[framework]) fail(`unknown framework "${opts.framework}" (next, hono, express, fetch)`, opts.json)
  const testnet = opts.testnet ?? false
  const payments = (opts.payments ?? (testnet ? 'tempo,base-sepolia' : 'tempo')).split(',').map((s) => s.trim())
  for (const p of payments) if (!PAYMENT_HELPERS[p]) fail(`unknown payment "${p}"`, opts.json)
  const price = opts.price ?? '0.001'
  if (!/^\d+(\.\d+)?$/.test(price)) fail(`invalid --price "${price}"`, opts.json)
  if (opts.recipient && !/^0x[0-9a-fA-F]{40}$/.test(opts.recipient)) fail('--recipient must be a 0x address', opts.json)

  const written: string[] = []
  const skipped: string[] = []
  const manual: string[] = []
  const write = (file: string, content: string) => {
    const path = join(dir, file)
    if (existsSync(path) && !opts.force) return skipped.push(file)
    writeFileSync(path, content)
    written.push(file)
  }

  const entry = ENTRY[framework]
  const configPath = framework === 'next' && entry.file(dir).startsWith('src') ? join('src', 'nortap.config.ts') : 'nortap.config.ts'
  write(configPath, configFile(payments, price))
  if (framework === 'next') {
    const proxyFile = entry.file(dir)
    const legacy = ['middleware.ts', 'middleware.js', join('src', 'middleware.ts'), join('src', 'middleware.js')].find((f) =>
      existsSync(join(dir, f)),
    )
    if (legacy && !opts.force)
      skipped.push(`${proxyFile} (found ${legacy}: rename it to proxy.ts and call nortap from it, see SKILL.md)`)
    else write(proxyFile, entry.code)

    // Turbopack can't bundle mppx's optional MCP import into the proxy; load mppx from node_modules.
    const nextConfig = ['next.config.ts', 'next.config.mjs', 'next.config.js', 'next.config.cjs'].find((f) =>
      existsSync(join(dir, f)),
    )
    if (!nextConfig)
      write(
        'next.config.ts',
        `import type { NextConfig } from 'next'\n\nconst nextConfig: NextConfig = {\n  // Required by nortap: load mppx from node_modules instead of bundling it into the proxy.\n  serverExternalPackages: ['mppx'],\n}\n\nexport default nextConfig\n`,
      )
    else if (!readFileSync(join(dir, nextConfig), 'utf8').includes('mppx'))
      manual.push(`Add \`serverExternalPackages: ['mppx']\` to ${nextConfig} (Turbopack can't bundle mppx into the proxy)`)
  }

  const envFile = framework === 'next' ? '.env.local' : '.env'
  const env: Record<string, string> = {
    MPP_SECRET_KEY: randomBytes(32).toString('base64'),
    NORTAP_RECIPIENT: opts.recipient ?? '0xYOUR_ADDRESS',
    NORTAP_TESTNET: String(testnet),
  }
  if (payments.includes('tempo-facilitator')) {
    env.TEMPO_API_KEY = 'tempo:sk:YOUR_KEY'
    env.TEMPO_PAYOUT_ADDRESS = opts.recipient ?? '0xYOUR_TEMPO_ADDRESS'
  }
  if (payments.some((p) => p === 'base' || p === 'celo' || p === 'celo-sepolia'))
    env.NORTAP_X402_FACILITATOR = 'https://YOUR_X402_FACILITATOR'
  const envAdded = upsertEnv(join(dir, envFile), env)
  upsertEnv(
    join(dir, '.env.example'),
    Object.fromEntries(Object.keys(env).map((k) => [k, k === 'MPP_SECRET_KEY' ? '# openssl rand -base64 32' : ''])),
  )

  const todo: string[] = []
  const pkgPath = join(dir, 'package.json')
  const pkg = existsSync(pkgPath) ? JSON.parse(readFileSync(pkgPath, 'utf8')) : {}
  if (!{ ...pkg.dependencies, ...pkg.devDependencies }.nortap) todo.push(`${packageManager(dir)} nortap`)
  if (!opts.recipient) todo.push(`Set NORTAP_RECIPIENT in ${envFile} to the address that should receive payments`)
  if (env.TEMPO_API_KEY) todo.push(`Set TEMPO_API_KEY (scope mpp:write) and TEMPO_PAYOUT_ADDRESS in ${envFile}`)
  if (env.NORTAP_X402_FACILITATOR)
    todo.push(`Set NORTAP_X402_FACILITATOR in ${envFile} to a mainnet x402 facilitator URL (or use --payments tempo-facilitator)`)
  todo.push(...manual)
  if (entry.snippet) todo.push(`Register the middleware:\n\n${entry.snippet}\n`)
  todo.push('Add the same env vars to your hosting provider (never commit MPP_SECRET_KEY)')
  todo.push('Run your app, then: npx nortap check http://localhost:<port>/<a-page> (expect agent 402, human not 402)')

  if (opts.json) {
    console.log(JSON.stringify({ ok: true, framework, payments, written, skipped, env: { file: envFile, added: envAdded }, todo }, null, 2))
    return
  }
  console.log(`nortap init (${framework})\n`)
  for (const f of written) console.log(`  + ${relative(dir, join(dir, f)) || f}`)
  for (const f of skipped) console.log(`  = skipped ${f}`)
  if (envAdded.length) console.log(`  + ${envFile}: ${envAdded.join(', ')}`)
  console.log('\nNext steps')
  todo.forEach((t, i) => console.log(`  ${i + 1}. ${t}`))
}

// ---------------------------------------------------------------------------

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    framework: { type: 'string' },
    payments: { type: 'string' },
    recipient: { type: 'string' },
    price: { type: 'string' },
    testnet: { type: 'boolean' },
    dir: { type: 'string' },
    force: { type: 'boolean' },
    json: { type: 'boolean' },
    agent: { type: 'string' },
    human: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
})

const [command, ...rest] = positionals
if (values.help || !command) console.log(HELP)
else if (command === 'init') init(values)
else if (command === 'check') await check(rest[0] ?? '', values)
else fail(`unknown command "${command}"\n\n${HELP}`)
