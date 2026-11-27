import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { Hono } from 'hono'
import { nortap as nortapExpress } from '../src/adapters/express.js'
import { nortap as nortapHono } from '../src/adapters/hono.js'
import { Store, tempo } from '../src/index.js'

const config = {
  secretKey: 'test-secret-key-that-is-at-least-32-bytes-long!!',
  store: Store.memory(),
  payments: [tempo({ recipient: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', testnet: true })],
}
const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36'

describe('hono', () => {
  const app = new Hono()
  app.use('*', nortapHono(config))
  app.get('/post', (c) => c.html('<h1>post</h1>'))

  test('human gets the page', async () => {
    const res = await app.request('/post', { headers: { 'user-agent': CHROME } })
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('<h1>post</h1>')
  })
  test('agent gets 402', async () => {
    const res = await app.request('/post', { headers: { 'user-agent': 'GPTBot/1.3' } })
    expect(res.status).toBe(402)
    expect(res.headers.get('www-authenticate')).toContain('method="tempo"')
  })
})

describe('express', () => {
  let base = ''
  let close = () => {}
  beforeAll(async () => {
    const app = express()
    app.use(nortapExpress(config))
    app.get('/post', (_req, res) => {
      res.send('<h1>post</h1>')
    })
    const server = app.listen(0)
    await new Promise((r) => server.once('listening', r))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    close = () => server.close()
  })
  afterAll(() => close())

  test('human gets the page', async () => {
    const res = await fetch(`${base}/post`, { headers: { 'user-agent': CHROME } })
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('<h1>post</h1>')
  })
  test('agent gets 402 with a problem body', async () => {
    const res = await fetch(`${base}/post`, { headers: { 'user-agent': 'Claude-User/1.0' } })
    expect(res.status).toBe(402)
    expect(res.headers.get('www-authenticate')).toContain('method="tempo"')
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect((await res.json()).status).toBe(402)
  })
  test('agent challenge is bound to the real URL', async () => {
    const res = await fetch(`${base}/post?x=1`, { headers: { 'user-agent': 'Claude-User/1.0' } })
    expect(res.status).toBe(402)
    const body = await res.json()
    expect(body.detail).toContain('/post')
  })
})
