import { once } from 'node:events'
import { request, type IncomingMessage } from 'node:http'
import { createInterface } from 'node:readline'
import { expect, test, vi } from 'vitest'
import type { Monitor } from '../shared/telemetry.ts'
import { createApp } from '../server/http.ts'
import { openStore } from '../server/store.ts'

const host = '127.0.0.1:3000'
async function fixture(cleanup: (fn: () => void) => void) {
  const store = openStore(':memory:')
  const listeners = new Set<() => void>()
  const monitor: Monitor = {
    snapshot: () => ({ ...store.inventory(), health: {}, processes: {}, alerts: [], history: [] }),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    poll: vi.fn(async () => {}), probe: vi.fn(async () => 'tested'), apply: vi.fn(),
    remove: vi.fn(), reset: vi.fn(), close: vi.fn(), pause: vi.fn(), rollback: vi.fn(), ack: vi.fn(),
  }
  const server = createApp(store, monitor).listen(0, '127.0.0.1')
  cleanup(() => {
    server.close()
    server.closeAllConnections()
    store.close()
  })
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('No port')
  const port = address.port
  let csrf = ''
  function send(path: string, body?: unknown, headers = {}, method = body === undefined ? 'GET' : 'POST') {
    return new Promise<IncomingMessage>((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port, path, method, headers: {
        host, origin: `http://${host}`, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json', ...headers,
      } }, resolve)
      req.on('error', reject).end(JSON.stringify(body))
    })
  }
  async function api(...args: Parameters<typeof send>) {
    const response = await send(...args)
    let text = ''
    for await (const chunk of response.setEncoding('utf8')) text += chunk
    return { status: response.statusCode, headers: response.headers, data: text && JSON.parse(text) }
  }
  const snapshot = await api('/api/snapshot')
  csrf = snapshot.data.csrf
  expect(csrf).toBeTruthy()
  return { store, monitor, listeners, snapshot, api, send }
}

test('restricts host, origin and mutations; keeps private files and oversized imports out', async ({ onTestFinished }) => {
  const { api, snapshot, monitor } = await fixture(onTestFinished)
  expect(snapshot.headers['cache-control']).toContain('no-store')
  expect(snapshot.headers['access-control-allow-origin']).toBeUndefined()
  expect((await api('/api/snapshot', undefined, { host: 'evil.test:3000' })).status).toBe(403)
  expect((await api('/api/snapshot', undefined, { host: 'localhost:3000', origin: 'http://localhost:3000' })).status).toBe(200)
  for (const headers of [{ origin: 'http://evil.test' }, { origin: '' }, { 'X-CSRF-Token': '' }]) {
    expect((await api('/api/servers/poll', { id: 'instabox' }, headers)).status).toBe(403)
  }
  expect((await api('/api/servers/poll', { id: 'instabox', confirmWake: 'true' })).status).toBe(400)
  expect(monitor.poll).not.toHaveBeenCalled()
  expect((await api('/api/restore', { backup: 'x'.repeat(1024 ** 2) })).status).toBe(413)
  for (const path of ['/server/main.ts', '/control.sqlite', '/aliases.txt', '/.env']) {
    expect((await api(path)).status).toBe(404)
  }
})

test('forwards validated drafts, wake confirmation and probe ticket', async ({ onTestFinished }) => {
  const { api, monitor, store } = await fixture(onTestFinished)
  const draft = { ...store.inventory().servers[0], alias: 'test-vm' }
  const body = { draft, confirmWake: true }
  const { data } = await api('/api/servers/probe', body)
  expect(data).toEqual({ ticket: 'tested' })
  expect(monitor.probe).toHaveBeenCalledWith(draft, true)
  expect((await api('/api/servers/apply', { ...body, ...data })).status).toBe(200)
  expect(monitor.apply).toHaveBeenCalledWith(draft, 'tested', true)
})

test('restore requires a fresh matching preview and replaces inventory once', async ({ onTestFinished }) => {
  const { api, store, monitor } = await fixture(onTestFinished)
  const backup = (await api('/api/backup')).data
  backup.accounts = []
  const preview = async () => (await api('/api/restore', { backup, mode: 'preview' })).data.ticket
  const apply = (ticket: string, value = backup) => api('/api/restore', { backup: value, ticket, mode: 'apply' })
  expect((await apply(await preview(), store.backup())).status).toBe(409)
  const stale = await preview()
  await api('/api/preferences', { ...backup.preferences, cpu: 71 })
  expect((await apply(stale)).status).toBe(409)
  const expired = await preview()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 301_000)
  try { expect((await apply(expired)).status).toBe(409) } finally { clock.mockRestore() }
  expect(store.inventory().accounts.length).toBeGreaterThan(0)
  const ticket = await preview()
  expect((await apply(ticket)).status).toBe(200)
  expect(store.inventory().accounts).toHaveLength(0)
  expect((await apply(ticket)).status).toBe(409)
  expect(monitor.reset).toHaveBeenCalledTimes(1)
  expect((await api('/api/servers/instabox', undefined, {}, 'DELETE')).status).toBe(200)
  expect(monitor.reset).toHaveBeenCalledTimes(1)
  expect(monitor.remove).toHaveBeenCalledWith('instabox')
})

test('two streams share one monitor, receive changes and reconnect without polling', async ({ onTestFinished }) => {
  const { api, send, listeners, monitor, store } = await fixture(onTestFinished)
  async function connect() {
    const response = await send('/api/events')
    expect(response.headers['content-type']).toContain('text/event-stream')
    const lines = createInterface({ input: response })[Symbol.asyncIterator]()
    async function next() {
      for (;;) {
        const { value, done } = await lines.next()
        if (done) throw Error('Stream ended')
        if (value.startsWith('data:')) return JSON.parse(value.slice(5))
      }
    }
    expect(await next()).toEqual(monitor.snapshot())
    return { next, close: () => response.destroy() }
  }
  const a = await connect(), b = await connect()
  expect(listeners.size).toBe(2)
  const account = { ...store.inventory().accounts[0], notes: 'updated' }
  expect((await api('/api/accounts', account)).status).toBe(200)
  for (const stream of [a, b]) {
    expect((await stream.next()).accounts).toContainEqual(account)
    stream.close()
  }
  await vi.waitFor(() => expect(listeners.size).toBe(0))
  const reconnected = await connect()
  reconnected.close()
  await vi.waitFor(() => expect(listeners.size).toBe(0))
  expect(monitor.poll).not.toHaveBeenCalled()
})
