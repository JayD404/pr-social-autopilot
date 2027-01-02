import { once } from 'node:events'
import { request, type IncomingMessage } from 'node:http'
import { createInterface } from 'node:readline'
import { expect, test, vi } from 'vitest'
import type { Monitor } from '../shared/telemetry.ts'
import { createApp } from '../server/http.ts'
import { openStore } from '../server/store.ts'
import { fixtureAccess } from './fixtureAccess.ts'

const host = '127.0.0.1:3000'
async function fixture(cleanup: (fn: () => void) => void) {
  const store = openStore(':memory:')
  const listeners = new Set<() => void>()
  const monitor: Monitor = {
    snapshot: () => ({ ...store.inventory(), health: {}, processes: {}, alerts: [], history: [], balances: {},
      balanceSettings: store.balanceSettings() }),
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    poll: vi.fn(async () => {}),
    probe: vi.fn(async () => 'tested'),
    apply: vi.fn(),
    remove: vi.fn(),
    reset: vi.fn(),
    close: vi.fn(),
    pause: vi.fn(),
    rollback: vi.fn(),
    ack: vi.fn(),
  }
  const auth=fixtureAccess()
  const server = createApp(store, monitor, auth).listen(0, '127.0.0.1')
  cleanup(() => {
    server.close()
    server.closeAllConnections()
    store.close()
    auth.ids.close()
  })
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('No port')
  const port = address.port
  let csrf = ''
  function send(
    path: string,
    body?: unknown,
    headers = {},
    method = body === undefined ? 'GET' : 'POST',
  ) {
    return new Promise<IncomingMessage>((resolve, reject) => {
      const req = request(
        {
          hostname: '127.0.0.1',
          port,
          path,
          method,
          headers: {
            host,
            origin: `http://${host}`,
            'X-CSRF-Token': csrf,
            'Content-Type': 'application/json',
            ...headers,
          },
        },
        resolve,
      )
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
  return { store, monitor, listeners, snapshot, api, send, auth }
}

test('Clerk-only retains origin checks and rejects anonymous API and realtime requests',async({onTestFinished})=>{
  const {api,auth,send}=await fixture(onTestFinished)
  const host='panel.example.org',origin=`https://${host}`
  auth.edge={host,origin,verify:null}
  const headers={host,origin,'Cf-Access-Jwt-Assertion':'ignored'}
  expect((await api('/api/me',undefined,headers)).status).toBe(200)
  expect((await api('/api/me',undefined,{...headers,origin:'https://other.example.org'})).status).toBe(403)
  auth.session=async()=>null
  for(const path of ['/about','/terms','/privacy']){
    const response=await send(path,undefined,headers)
    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toContain('text/html')
    response.resume()
  }
  expect((await api('/api/auth-config',undefined,headers)).status).toBe(200)
  expect((await send('/',undefined,headers)).headers.location).toBe('/login')
  for(const path of ['me','snapshot','events','users','backup'])
    expect((await api('/api/'+path,undefined,headers)).status).toBe(401)
})

test('production limits writes separately from reads and caps simultaneous streams',async({onTestFinished})=>{
  const {api,auth,send}=await fixture(onTestFinished)
  const host='panel.example.org',origin=`https://${host}`
  auth.edge={host,origin,verify:null}
  const headers={host,origin}
  for(let i=0;i<60;i++)expect((await send('/api/users',{id:auth.ids.owner,blocked:true},headers)).statusCode).toBe(403)
  expect((await send('/api/users',{},headers)).statusCode).toBe(429)
  expect((await api('/api/me',undefined,headers)).status).toBe(200)
  const streams=await Promise.all(Array.from({length:8},()=>send('/api/events',undefined,headers)))
  try {
    expect(streams.every(s=>s.statusCode===200)).toBe(true)
    expect((await send('/api/events',undefined,headers)).statusCode).toBe(429)
  }finally{for(const s of streams)s.destroy()}
})

test('production gate requires Access before Clerk and matching identities',async({onTestFinished})=>{
  const {api,auth}=await fixture(onTestFinished)
  const host='panel.example.org',origin=`https://${host}`
  auth.edge={host,origin,async verify(assertion){
    if(assertion==='invalid')throw Error()
    return {email:assertion==='match'?'owner@example.org':'other@example.org',expires:Date.now()+30000}
  }}
  expect((await api('/api/me')).status).toBe(403)
  expect((await api('/api/auth-config',undefined,{host,origin})).status).toBe(403)
  for(const assertion of ['invalid','mismatch','match']){
    const headers={host,origin,'Cf-Access-Jwt-Assertion':assertion}
    expect((await api('/api/me',undefined,headers)).status).toBe(assertion==='match'?200:403)
    expect((await api('/api/me',undefined,{...headers,origin:'https://other.example.org'})).status).toBe(403)
  }
})

test('restricts host, origin and mutations; keeps private files and oversized imports out', async ({
  onTestFinished,
}) => {
  const { api, snapshot, monitor } = await fixture(onTestFinished)
  expect(snapshot.headers['cache-control']).toContain('no-store')
  expect(snapshot.headers['access-control-allow-origin']).toBeUndefined()
  expect((await api('/api/snapshot', undefined, { host: 'evil.test:3000' })).status).toBe(403)
  expect(
    (await api('/api/snapshot', undefined, { host: 'localhost:3000', origin: 'http://localhost:3000' }))
      .status,
  ).toBe(200)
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

test('restore requires a fresh matching preview and replaces inventory once', async ({
  onTestFinished,
}) => {
  const { api, store, monitor } = await fixture(onTestFinished)
  const backup = (await api('/api/backup')).data
  backup.accounts = []
  const preview = async () => (await api('/api/restore', { backup, mode: 'preview' })).data.ticket
  const apply = (ticket: string, value = backup) =>
    api('/api/restore', { backup: value, ticket, mode: 'apply' })
  expect((await apply(await preview(), store.backup())).status).toBe(409)
  const stale = await preview()
  await api('/api/preferences', { ...backup.preferences, cpu: 71 })
  expect((await apply(stale)).status).toBe(409)
  const expired = await preview()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 301_000)
  try {
    expect((await apply(expired)).status).toBe(409)
  } finally {
    clock.mockRestore()
  }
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

test('two streams share one monitor, receive changes and reconnect without polling', async ({
  onTestFinished,
}) => {
  const { api, send, listeners, monitor, store } = await fixture(onTestFinished)
  async function connect() {
    const response = await send('/api/events')
    expect(response.headers['content-type']).toContain('text/event-stream')
    const lines = createInterface({ input: response })[Symbol.asyncIterator]()
    async function next() {
      for (;;) {
        const { value, done } = await lines.next()
        if (done) throw Error('Stream ended')
        if (value.startsWith('data:')) {
          const payload = JSON.parse(value.slice(5))
          if (payload.accounts) return payload
        }
      }
    }
    expect(await next()).toEqual(monitor.snapshot())
    return { next, close: () => response.destroy() }
  }
  const a = await connect(),
    b = await connect()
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

test('finance notifications update two streams only on commit; invalid and stale requests cannot write', async ({
  onTestFinished,
}) => {
  const { api, send, monitor } = await fixture(onTestFinished)
  const batch = {
    source: 'manual',
    rows: [
      {
        kind: 'day',
        op: 'upsert',
        accountId: 'jigs',
        date: '2026-12-30',
        observedAt: '2026-12-30T01:00:00.000Z',
        amount: '0.90',
        provisional: false,
      },
    ],
  }
  const base = '/api/finance'
  expect((await api(base + '/preview', batch, { Origin: 'https://example.com' })).status).toBe(403)
  expect((await api(base + '/preview', { pad: 'a'.repeat(1024 * 1024) })).status).toBe(413)
  const preview = await api(base + '/preview', batch)
  expect(preview.status).toBe(200)
  const streams = await Promise.all(
    [1, 2].map(async () => {
      const response = await send('/api/events')
      const lines = createInterface({ input: response })[Symbol.asyncIterator]()
      async function revision() {
        while (true) {
          const line = await lines.next()
          if (line.done) throw Error('Stream ended')
          if (line.value === 'event: finance')
            return JSON.parse((await lines.next()).value!.slice(5)).revision
        }
      }
      return { response, revision, initial: await revision() }
    }),
  )
  const body = { batch, ticket: preview.data.ticket }
  const receipt = await api(base + '/apply', body)
  expect(receipt.status).toBe(200)
  for (const stream of streams) {
    expect(await stream.revision()).toBe(stream.initial + 1)
    stream.response.destroy()
  }
  expect((await api(base + '/apply', body)).status).toBe(409)
  const filter = '?from=2026-12-30&to=2026-12-30&currency=USD&unit=day&accountId=jigs'
  expect((await api(base + '/rows' + filter + '&kind=day')).data.rows).toHaveLength(1)
  expect((await api(base + '/report' + filter)).data.cards.earnings.value).toBe('0.9')
  expect(monitor.poll).not.toHaveBeenCalled()
})
