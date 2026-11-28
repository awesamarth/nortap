import { describe, expect, test } from 'bun:test'
import { createDetector, createUserAgentMatcher } from '../src/detect.js'

const CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36'
const SAFARI_IOS =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1'
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:150.0) Gecko/20100101 Firefox/150.0'

const req = (headers: Record<string, string>) => new Request('https://example.com/post', { headers })

describe('user-agent matching', () => {
  const match = createUserAgentMatcher()

  test.each([
    ['Claude-User/1.0', 'Claude-User'],
    ['Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)', 'ClaudeBot'],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-SearchBot/1.0; +https://www.anthropic.com/claude-searchbot) Chrome/85.0 Safari/537.36',
      'Claude-SearchBot',
    ],
    ['Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-Agent/1.0) Chrome/154.0.0.0 Safari/537.36', 'Claude-Agent'],
    ['Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot', 'ChatGPT-User'],
    ['Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.3; +https://openai.com/gptbot)', 'GPTBot'],
    ['Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)', 'PerplexityBot'],
    ['HatchFeed/1.0 (+https://agent.meta.ai; link preview)', 'HatchFeed'],
    ['meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)', 'meta-externalagent'],
    ['mppx/0.22.1 AIAgent/claude-code', 'mppx'],
  ])('%s -> %s', (ua, token) => {
    expect(match(ua)?.token?.toLowerCase()).toBe(token.toLowerCase())
  })

  test.each([CHROME, SAFARI_IOS, FIREFOX, 'Mozilla/5.0 VSCodeHelper/1.0', 'Museum-Browser/2.0', ''])(
    'human/unrelated UA is not an agent: %s',
    (ua) => {
      expect(match(ua)).toBeUndefined()
    },
  )

  test('include / exclude / tokens', () => {
    expect(createUserAgentMatcher({ include: ['MyBot'] })('MyBot/2')?.token).toBe('MyBot')
    expect(createUserAgentMatcher({ exclude: ['GPTBot'] })('GPTBot/1.3')).toBeUndefined()
    expect(createUserAgentMatcher({ tokens: ['OnlyMe'] })('GPTBot/1.3')).toBeUndefined()
  })

  test('returns operator metadata from the bundled list', () => {
    const m = match('Claude-User/1.0')
    expect(m?.operator).toContain('Anthropic')
  })
})

describe('protocol signals', () => {
  const detect = createDetector()
  test('payment credential marks a request as an agent even with a browser UA', () => {
    expect(detect(req({ 'user-agent': CHROME, authorization: 'Payment eyJ...' }))?.signal).toBe('payment-credential')
    expect(detect(req({ 'user-agent': CHROME, 'payment-signature': 'abc' }))?.signal).toBe('payment-credential')
  })
  test('Accept-Payment and Signature-Agent', () => {
    expect(detect(req({ 'user-agent': CHROME, 'accept-payment': 'tempo/charge' }))?.signal).toBe('accept-payment')
    expect(detect(req({ 'user-agent': CHROME, 'signature-agent': '"https://agent.example"' }))?.signal).toBe(
      'signature-agent',
    )
  })
  test('AgentCash: generic UA, identified by X-Client-Id / X-Wallet-Address', () => {
    const d = detect(req({ 'user-agent': 'node', 'x-client-id': 'agentcash@0.17.1' }))
    expect(d).toMatchObject({ signal: 'client-header', token: 'agentcash' })
    expect(detect(req({ 'user-agent': 'node', 'x-wallet-address': '0xabc' }))?.signal).toBe('client-header')
    expect(detect(req({ 'user-agent': 'node' }))).toBeUndefined()
  })
  test('bearer auth from a browser is human', () => {
    expect(detect(req({ 'user-agent': CHROME, authorization: 'Bearer abc' }))).toBeUndefined()
  })
  test('protocolSignals: false ignores headers', () => {
    expect(createDetector({ protocolSignals: false })(req({ 'user-agent': CHROME, 'accept-payment': 'x' }))).toBeUndefined()
  })
})
