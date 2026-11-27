import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { baseSepolia, createNortap, normalizePrice, Store, tempo, tempoFacilitator, withNortap } from '../src/index.js'

const RECIPIENT = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const SECRET = 'test-secret-key-that-is-at-least-32-bytes-long!!'
const CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36'

const get = (path: string, headers: Record<string, string> = {}, method = 'GET') =>
  new Request(`https://blog.example.com${path}`, { method, headers })

const gate = createNortap({
  secretKey: SECRET,
  store: Store.memory(),
  payments: [tempo({ recipient: RECIPIENT, testnet: true }), baseSepolia({ recipient: RECIPIENT })],
  routes: { '/premium/*': '0.05', '/pricing': false },
  agents: { block: ['Bytespider'] },
})

const decode = (b64: string) => JSON.parse(Buffer.from(b64, 'base64url').toString())

describe('normalizePrice', () => {
  test('accepts strings and numbers', () => {
    expect(normalizePrice('0.001')).toBe('0.001')
    expect(normalizePrice('$0.01')).toBe('0.01')
    expect(normalizePrice(0.001)).toBe('0.001')
    expect(normalizePrice(1)).toBe('1')
    expect(() => normalizePrice('abc')).toThrow()
    expect(() => normalizePrice(-1)).toThrow()
  })
})

describe('decisions', () => {
  test('humans pass', async () => {
    expect(await gate.evaluate(get('/post', { 'user-agent': CHROME }))).toMatchObject({ action: 'pass', reason: 'human' })
  })

  test('free paths pass for agents', async () => {
    for (const p of ['/robots.txt', '/llms.txt', '/sitemap.xml', '/sitemap-posts.xml', '/.well-known/security.txt'])
      expect(await gate.evaluate(get(p, { 'user-agent': 'GPTBot/1.3' }))).toMatchObject({
        action: 'pass',
        reason: 'free-path',
      })
  })

  test('HEAD is free by default', async () => {
    expect(await gate.evaluate(get('/post', { 'user-agent': 'GPTBot/1.3' }, 'HEAD'))).toMatchObject({
      action: 'pass',
      reason: 'method',
    })
  })

  test('route set to false is free', async () => {
    expect(await gate.evaluate(get('/pricing', { 'user-agent': 'Claude-User/1.0' }))).toMatchObject({
      action: 'pass',
      reason: 'free-route',
    })
  })

  test('allowed link-preview fetcher passes', async () => {
    expect(
      await gate.evaluate(get('/post', { 'user-agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)' })),
    ).toMatchObject({ action: 'pass', reason: 'allowed-agent' })
  })

  test('blocked agent gets 403', async () => {
    const d = await gate.evaluate(get('/post', { 'user-agent': 'Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com)' }))
    expect(d.action).toBe('block')
    if (d.action === 'block') expect(d.response.status).toBe(403)
  })

  test('agent gets a 402 with MPP + x402 challenges', async () => {
    const d = await gate.evaluate(get('/post', { 'user-agent': 'Claude-User/1.0' }))
    expect(d.action).toBe('challenge')
    if (d.action !== 'challenge') return
    const res = d.response
    expect(res.status).toBe(402)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const www = res.headers.get('www-authenticate') ?? ''
    expect(www).toContain('method="tempo"')
    expect(www).toContain('method="evm"')
    expect(www).toContain('realm="blog.example.com"')
    expect(www).toContain('description="Read blog.example.com/post"')

    // Amounts: $0.001 in 6-decimal base units.
    const requests = [...www.matchAll(/request="([^"]+)"/g)].map((m) => decode(m[1]!))
    expect(requests.every((r) => r.amount === '1000')).toBe(true)
    expect(requests.every((r) => r.recipient === RECIPIENT)).toBe(true)

    const x402 = decode(res.headers.get('payment-required')!)
    expect(x402.x402Version).toBe(2)
    expect(x402.accepts[0]).toMatchObject({ network: 'eip155:84532', amount: '1000', payTo: RECIPIENT, scheme: 'exact' })
    expect(x402.resource.url).toBe('https://blog.example.com/post')

    const body = await res.json()
    expect(body.status).toBe(402)
  })

  test('route price applies', async () => {
    const d = await gate.evaluate(get('/premium/report', { 'user-agent': 'GPTBot/1.3' }))
    if (d.action !== 'challenge') throw new Error(`expected challenge, got ${d.action}`)
    const req = decode([...(d.response.headers.get('www-authenticate') ?? '').matchAll(/request="([^"]+)"/g)][0]![1]!)
    expect(req.amount).toBe('50000')
  })

  test('a bogus credential is rejected with a fresh 402, even from a browser UA', async () => {
    const d = await gate.evaluate(get('/post', { 'user-agent': CHROME, authorization: 'Payment not-a-real-credential' }))
    expect(d.action).toBe('challenge')
  })

  test('agent detected via Accept-Payment', async () => {
    const d = await gate.evaluate(get('/post', { 'user-agent': 'curl/8.7.1', 'accept-payment': 'tempo/charge' }))
    expect(d.action).toBe('challenge')
  })
})

describe('config errors', () => {
  test('needs payments', () => {
    expect(() => createNortap({ payments: [] })).toThrow(/payment/)
  })
  test('missing secret key fails closed for agents only', async () => {
    const prev = process.env.MPP_SECRET_KEY
    delete process.env.MPP_SECRET_KEY
    const g = createNortap({ payments: [tempo({ recipient: RECIPIENT, testnet: true })] })
    expect((await g.evaluate(get('/post', { 'user-agent': CHROME }))).action).toBe('pass')
    const d = await g.evaluate(get('/post', { 'user-agent': 'GPTBot/1.3' }))
    expect(d.action).toBe('error')
    if (d.action === 'error') expect(d.response.status).toBe(503)
    if (prev) process.env.MPP_SECRET_KEY = prev
  })
  test('onError: allow lets agents through', async () => {
    const g = createNortap({ payments: [tempo({ recipient: RECIPIENT, testnet: true })], onError: 'allow', secretKey: 'short' })
    expect(await g.evaluate(get('/post', { 'user-agent': 'GPTBot/1.3' }))).toMatchObject({ action: 'pass', reason: 'error-allowed' })
  })
  test('two payments on the same rail are rejected', async () => {
    const g = createNortap({
      secretKey: SECRET,
      payments: [baseSepolia({ recipient: RECIPIENT }), tempoFacilitator({ testnet: true, apiKey: 'x', payoutAddress: RECIPIENT })],
    })
    await expect(g.payments()).rejects.toThrow(/same rail/)
  })
})

describe('withNortap (fetch handler)', () => {
  let server: ReturnType<typeof Bun.serve>
  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      fetch: withNortap(
        { secretKey: SECRET, store: Store.memory(), payments: [tempo({ recipient: RECIPIENT, testnet: true })] },
        () => new Response('<h1>hello</h1>', { headers: { 'content-type': 'text/html' } }),
      ),
    })
  })
  afterAll(() => server.stop(true))

  test('human 200, agent 402', async () => {
    const human = await fetch(new URL('/post', server.url), { headers: { 'user-agent': CHROME } })
    expect(human.status).toBe(200)
    expect(await human.text()).toBe('<h1>hello</h1>')
    const agent = await fetch(new URL('/post', server.url), { headers: { 'user-agent': 'Claude-User/1.0' } })
    expect(agent.status).toBe(402)
    expect(agent.headers.get('www-authenticate')).toContain('method="tempo"')
  })
})

describe('misconfiguration never affects humans', () => {
  test('missing recipient env var: humans pass, agents get 503', async () => {
    const g = createNortap({
      secretKey: SECRET,
      payments: [tempo({ recipient: process.env.DOES_NOT_EXIST as string, testnet: true })],
    })
    expect((await g.evaluate(get('/post', { 'user-agent': CHROME }))).action).toBe('pass')
    const d = await g.evaluate(get('/post', { 'user-agent': 'GPTBot/1.3' }))
    expect(d.action).toBe('error')
    if (d.action === 'error') expect(String(d.error)).toContain('env var')
  })
  test('invalid price: humans pass, agents get 503', async () => {
    const g = createNortap({ secretKey: SECRET, price: 'one dollar', payments: [tempo({ recipient: RECIPIENT, testnet: true })] })
    expect((await g.evaluate(get('/post', { 'user-agent': CHROME }))).action).toBe('pass')
    expect((await g.evaluate(get('/post', { 'user-agent': 'GPTBot/1.3' }))).action).toBe('error')
  })
  test('base() without a facilitator explains what to do', async () => {
    const { base } = await import('../src/index.js')
    const g = createNortap({ secretKey: SECRET, payments: [base({ recipient: RECIPIENT })] })
    const d = await g.evaluate(get('/post', { 'user-agent': 'GPTBot/1.3' }))
    if (d.action !== 'error') throw new Error('expected error')
    expect(String(d.error)).toContain('tempoFacilitator')
  })
})
