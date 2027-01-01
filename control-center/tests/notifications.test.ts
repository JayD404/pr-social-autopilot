import { afterEach, expect, it, vi } from 'vitest'
import { generateVAPIDKeys, sendNotification } from 'web-push'
import type { Router } from 'express'
import { openStore } from '../server/store.ts'
import { createHistory } from '../server/history.ts'
import { evaluateResources } from '../server/resource-alerts.ts'
import { notificationRouter, quiet } from '../server/notifications.ts'
import type { Alert, Monitor } from '../shared/telemetry.ts'

vi.mock('web-push', { spy: true })
const stores: ReturnType<typeof openStore>[] = []
afterEach(() => {
  stores.splice(0).forEach(store => store.close())
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const settings = { telegram: true, push: true, quietStart: '', quietEnd: '', events: ['account', 'recovery'] }
const endpoint = 'https://fcm.googleapis.com/fcm/send/example'
const subscription = { endpoint, keys: { auth: Buffer.alloc(16).toString('base64url'), p256dh: generateVAPIDKeys().publicKey } }
const alert = { id: 'incident', at: Date.now(), read: false, serverId: 'private', accountId: 'private', message: 'private' }

// Dispatch directly through Express, without opening a listener.
function request(router: Router, url: string, body?: unknown) {
  return new Promise<{ status: number; data: unknown }>((resolve, reject) => {
    const res = {
      code: 200,
      status(code: number) { this.code = code; return this },
      json(data: unknown) { resolve({ status: this.code, data }) },
    }
    router({ method: body === undefined ? 'GET' : 'POST', url, body } as never, res as never, reject)
  })
}

function setup(enabled = true) {
  vi.useFakeTimers()
  const vapid = generateVAPIDKeys()
  vi.stubEnv('VAPID_PUBLIC_KEY', vapid.publicKey)
  vi.stubEnv('VAPID_PRIVATE_KEY', vapid.privateKey)
  vi.stubEnv('VAPID_SUBJECT', 'mailto:test@example.org')
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test')
  vi.stubEnv('TELEGRAM_CHAT_ID', 'test')
  const telegram = vi.fn(async () => Response.json({ ok: true }))
  vi.stubGlobal('fetch', telegram)
  const push = vi.mocked(sendNotification).mockResolvedValue({ statusCode: 201, headers: {}, body: '' })
  const store = openStore(':memory:')
  stores.push(store)
  let alerts: Alert[] = []
  let notify: (() => void) | undefined
  const monitor = {
    snapshot: () => ({ alerts }),
    subscribe(fn: () => void) { notify = fn },
    ack: vi.fn(),
  } as unknown as Monitor
  const mount = () => notificationRouter(store, monitor, enabled)
  const router = mount()
  return { telegram, push, router, mount, monitor, store, async emit(next: Alert[]) {
    alerts = next
    notify?.()
    await vi.advanceTimersByTimeAsync(0)
  } }
}

it('handles overnight and daytime quiet periods with an exclusive end', () => {
  expect(quiet('22:00', '07:00', '23:59')).toBe(true)
  expect(quiet('22:00', '07:00', '00:00')).toBe(true)
  expect(quiet('22:00', '07:00', '07:00')).toBe(false)
  expect(quiet('08:00', '09:00', '08:00')).toBe(true)
  expect(quiet('', '', '08:00')).toBe(false)
})

it('deduplicates replays and retries only the failed destination, without leaking alert data', async () => {
  const { telegram, push, router, mount, emit } = setup()
  await request(router, '/settings', settings)
  await request(router, '/subscribe', subscription)
  push.mockRejectedValueOnce({ statusCode: 503 })
  await emit([alert, alert])
  await emit([alert])
  expect(push).toHaveBeenCalledTimes(1)
  await emit([])
  vi.clearAllTimers() // Simulate restart with a pending retry and no in-memory history.
  const restored = mount()
  expect((await request(restored, '/')).data).toMatchObject({ settings })
  await emit([alert])
  await vi.advanceTimersByTimeAsync(60_000)
  expect(push).toHaveBeenCalledTimes(2)
  expect(telegram).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(telegram.mock.calls)).not.toContain('private')
  expect(push.mock.calls[0][1]).not.toContain('private')
})

it('suppresses disabled external delivery including tests', async () => {
  const { router, telegram, push, emit } = setup(false)
  await request(router, '/settings', settings)
  await request(router, '/subscribe', subscription)
  await emit([alert])
  expect((await request(router, '/test', {})).status).toBeGreaterThanOrEqual(400)
  expect(telegram).not.toHaveBeenCalled()
  expect(push).not.toHaveBeenCalled()
  expect((await request(router, '/')).data).toMatchObject({ telegramAvailable: false, publicKey: null })
})

it('delivers only sustained resource incidents and recovery, then acknowledges all in one broadcast', async () => {
  const { router, store, emit, telegram, monitor } = setup()
  const history = createHistory(store)
  await request(router, '/settings', { ...settings, events: ['resource', 'recovery'] })
  async function sample(at: number, ram: number) {
    evaluateResources(store.db, { serverId: 'host', at, ram, cpu: null, disk: 0, uptime: 0, reviews: {} },
      30, { cpu: 90, ram: 85, disk: 90 }, message => history.alert('host', message))
    await emit(history.alerts())
  }
  for (const at of [0, 30_000, 90_000, 120_000]) await sample(at, 90)
  expect(telegram).not.toHaveBeenCalled()
  await sample(150_000, 90)
  await sample(180_000, 90)
  expect(telegram).toHaveBeenCalledTimes(1)
  await sample(210_000, 50)
  expect(telegram).toHaveBeenCalledTimes(2)
  expect((await request(router, '/read-all', {})).status).toBe(200)
  expect(history.alerts().map(a => a.read)).toEqual([true, true])
  expect(monitor.ack).toHaveBeenCalledTimes(1)
})

it('suppresses quiet alerts without replay and sanitizes test delivery errors', async () => {
  const { router, emit, telegram, push } = setup()
  vi.setSystemTime(new Date('2026-12-31T23:30:00+07:00'))
  await request(router, '/settings', { ...settings, quietStart: '22:00', quietEnd: '07:00' })
  await emit([alert])
  vi.setSystemTime(new Date('2027-01-01T08:00:00+07:00'))
  await emit([alert])
  expect(telegram).not.toHaveBeenCalled()
  telegram.mockRejectedValueOnce(new Error('private'))
  const result = await request(router, '/test', { channel: 'telegram' })
  expect(result.status).toBe(502)
  expect(JSON.stringify(result.data)).not.toContain('private')
  expect(push).not.toHaveBeenCalled()
})

it('does not backfill disabled alerts and only sends selected event categories', async () => {
  const { router, telegram, emit } = setup()
  await emit([alert])
  await request(router, '/settings', settings)
  await emit([alert, { ...alert, id: 'down', accountId: undefined }])
  expect(telegram).not.toHaveBeenCalled()
  await emit([{ ...alert, id: 'up', accountId: undefined, message: 'Koneksi pulih' }])
  expect(telegram).toHaveBeenCalledTimes(1)
})

it('rejects invalid input, deletes expired subscriptions and supports unsubscribe', async () => {
  const { router, push, emit } = setup()
  for (const url of ['http://fcm.googleapis.com/send', 'https://localhost/a', 'https://fcm.googleapis.com.evil.org/x', 'https://a@fcm.googleapis.com/x']) {
    expect((await request(router, '/subscribe', { ...subscription, endpoint: url })).status).toBe(400)
  }
  expect((await request(router, '/settings', { ...settings, events: ['other'] })).status).toBe(400)
  expect((await request(router, '/settings', { ...settings, quietStart: '25:00' })).status).toBe(400)
  await request(router, '/settings', settings)
  await request(router, '/subscribe', subscription)
  push.mockRejectedValueOnce({ statusCode: 410 })
  await emit([alert])
  await emit([{ ...alert, id: 'second' }])
  await request(router, '/subscribe', subscription)
  await request(router, '/unsubscribe', { endpoint })
  await emit([{ ...alert, id: 'third' }])
  expect(push).toHaveBeenCalledTimes(1)
})
