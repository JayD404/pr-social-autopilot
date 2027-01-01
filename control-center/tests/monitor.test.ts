import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMonitor } from '../server/monitor.ts'
import { openStore } from '../server/store.ts'
import type { LogEvent, Monitor, Reading, Target, CursorMap } from '../shared/telemetry.ts'

const reading = (events: LogEvent[] = []): Reading => ({
  cpuTotal: 100, cpuIdle: 25, ram: 20, disk: 30, uptime: 600,
  cursors: { jigs: 'position' }, sources: { jigs: { running: true, events } },
})
const event = (type: LogEvent['type'], id: string): LogEvent => ({
  id, at: Date.now(), type, level: 'info', message: type,
})
const read = vi.fn(async (_target: Target, _previous: CursorMap, _signal: AbortSignal) => reading())
let store: ReturnType<typeof openStore>
let monitor: Monitor
const box = () => store.inventory().servers.find(s => s.id === 'instabox')!
const account = () => store.inventory().accounts.find(a => a.alias === 'jigs')!.id

beforeEach(() => {
  vi.useFakeTimers()
  read.mockReset()
  store = openStore(':memory:')
  for (const server of store.inventory().servers) store.saveServer({ ...server, alias: server.id })
  monitor = createMonitor(store, read)
})
afterEach(() => {
  monitor.close()
  store.db.close()
  vi.useRealTimers()
})

it('requires explicit wake consent and never reconnects Instabox on failure or restart', async () => {
  monitor.subscribe(() => {})
  monitor.subscribe(() => {})
  await vi.advanceTimersByTimeAsync(180_000)
  await expect(monitor.poll('instabox')).rejects.toThrow()
  await expect(monitor.probe(box())).rejects.toThrow()
  expect(read).not.toHaveBeenCalled()
  read.mockRejectedValueOnce(new Error('private detail'))
  await monitor.poll('instabox', true)
  await monitor.poll('lightsail')
  await vi.advanceTimersByTimeAsync(180_000)
  expect(read.mock.calls.filter(([target]) => target.kind === 'instabox')).toHaveLength(1)
  expect(read.mock.calls.filter(([target]) => target.kind === 'lightsail')).toHaveLength(4)
  expect(monitor.snapshot().health.instabox.connected).toBe(false)
  expect(JSON.stringify(monitor.snapshot())).not.toContain('private detail')
  expect(box().paused).toBe(true)
  monitor.close()
  monitor = createMonitor(store, read)
  await vi.advanceTimersByTimeAsync(180_000)
  expect(read.mock.calls.filter(([target]) => target.kind === 'instabox')).toHaveLength(1)
})

it('ignores late samples after pause and prevents overlapping reads', async () => {
  let resolve!: (reading: Reading) => void
  read.mockReturnValueOnce(new Promise<Reading>(done => { resolve = done }))
  const first = monitor.poll('instabox', true)
  const second = monitor.poll('instabox', true)
  expect(read).toHaveBeenCalledTimes(1)
  monitor.pause('instabox')
  expect(read.mock.calls[0][2].aborted).toBe(true)
  resolve(reading())
  await Promise.all([first, second])
  expect(monitor.snapshot().history).toEqual([])
})

it('validates interval, draft, version, expiry, single use and paused rollback', async () => {
  const original = box()
  const draft = { ...original, interval: 30, alias: 'new' }
  for (const interval of [29, 901]) await expect(monitor.probe({ ...draft, interval }, true)).rejects.toThrow()
  read.mockRejectedValueOnce(new Error('failed'))
  await expect(monitor.probe(draft, true)).rejects.toThrow()
  expect(box()).toEqual(original)
  const edited = await monitor.probe(draft, true)
  expect(() => monitor.apply({ ...draft, label: 'edited' }, edited, true)).toThrow()
  const expired = await monitor.probe(draft, true)
  await vi.advanceTimersByTimeAsync(300_000)
  expect(() => monitor.apply(draft, expired, true)).toThrow()
  const stale = await monitor.probe({ ...draft, interval: 900 }, true)
  const ticket = await monitor.probe(draft, true)
  monitor.apply(draft, ticket, true)
  expect(box()).toEqual(draft)
  expect(() => monitor.apply(draft, ticket, true)).toThrow()
  expect(() => monitor.apply({ ...draft, interval: 900 }, stale, true)).toThrow()
  monitor.rollback('instabox')
  expect(box()).toEqual({ ...original, paused: true })
})

it('keeps CPU deltas, cursors, deduplicated reviews and a bounded volatile log', async () => {
  const events = Array.from({ length: 201 }, (_, i) => event('review', String(i)))
  read.mockResolvedValueOnce(reading(events)).mockResolvedValueOnce({ ...reading(events), cpuTotal: 200, cpuIdle: 45 })
  await monitor.poll('instabox', true)
  await vi.advanceTimersByTimeAsync(60_000)
  const { history, processes } = monitor.snapshot()
  expect(history.map(s => s.cpu)).toEqual([null, 80])
  expect(history.map(s => s.reviews[account()])).toEqual([201, 0])
  expect(read.mock.calls[1][1]).toEqual({ jigs: 'position' })
  expect(processes[account()].events).toHaveLength(200)
  read.mockRejectedValueOnce(new Error())
  await vi.advanceTimersByTimeAsync(120_000)
  expect(monitor.snapshot().processes[account()].running).toBeNull()
  expect(monitor.snapshot().health.instabox.stale).toBe(true)
  monitor.close()
  monitor = createMonitor(store, read)
  expect(monitor.snapshot().processes[account()].events).toEqual([])
  vi.setSystemTime(Date.now() + 8 * 86400_000)
  await monitor.poll('instabox', true)
  expect(read.mock.calls.at(-1)![1]).toEqual({ jigs: 'position' })
  expect(monitor.snapshot().history).toHaveLength(1)
})

it('respects a long timer and persists acknowledgements for actionable alerts', async () => {
  read.mockResolvedValueOnce({ ...reading([
    event('warning', 'verification'), event('restart', 'a'), event('restart', 'b'),
    { ...event('wait', 'timer'), waitSeconds: 1200 },
  ]), ram: 100 })
  await monitor.poll('instabox', true)
  await vi.advanceTimersByTimeAsync(16 * 60_000)
  const alerts = monitor.snapshot().alerts
  expect(alerts.filter(a => !a.message.includes('pulih'))).toHaveLength(3)
  expect(alerts.filter(a => a.message.includes('RAM pulih'))).toHaveLength(1)
  monitor.ack(alerts[0].id)
  await vi.advanceTimersByTimeAsync(5 * 60_000)
  expect(monitor.snapshot().alerts.some(a => a.message === 'Belum ada aktivitas baru')).toBe(true)
  monitor.close()
  monitor = createMonitor(store, read)
  expect(monitor.snapshot().alerts.find(a => a.id === alerts[0].id)?.read).toBe(true)
})

it('invalidates tickets and stops automatic reads after a restore', async () => {
  const draft = { ...box(), paused: false }
  const ticket = await monitor.probe(draft, true)
  expect(() => monitor.apply(draft, ticket)).toThrow()
  monitor.apply(draft, ticket, true)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(read).toHaveBeenCalledTimes(2)
  const stale = await monitor.probe(draft, true)
  const backup = store.backup()
  store.restore(backup, 'preview')
  store.restore(backup, 'apply')
  monitor.reset()
  expect(() => monitor.apply(draft, stale, true)).toThrow()
  await vi.advanceTimersByTimeAsync(180_000)
  expect(read).toHaveBeenCalledTimes(3)
  expect(monitor.snapshot().processes[account()].running).toBeNull()
})

it('rolls back the cursor and event identity if the sample write fails', async () => {
  read.mockResolvedValue(reading([event('review', 'same-position')]))
  store.db.exec(`CREATE TRIGGER fail_sample BEFORE INSERT ON monitor_samples BEGIN SELECT RAISE(ABORT, 'fail'); END`)
  await monitor.poll('instabox', true)
  expect(monitor.snapshot().history).toEqual([])
  store.db.exec('DROP TRIGGER fail_sample')
  await monitor.poll('instabox', true)
  expect(read.mock.calls[1][1]).toEqual({})
  expect(monitor.snapshot().history[0].reviews[account()]).toBe(1)
})

it('rejects cross-ID aliases before reading, at apply time and at rollback', async () => {
  await expect(monitor.probe({ ...box(), alias: 'LIGHTSAIL' }, true)).rejects.toThrow(/alias/i)
  expect(read).not.toHaveBeenCalled()
  const draft = { ...box(), alias: 'new-host' }
  const competing = { ...box(), id: 'other', alias: 'NEW-HOST' }
  const ticket = await monitor.probe(competing, true)
  monitor.apply(draft, await monitor.probe(draft, true))
  expect(() => monitor.apply(competing, ticket)).toThrow(/alias/i)
  const previous = { ...competing, alias: 'INSTABOX' }
  monitor.apply(previous, await monitor.probe(previous, true))
  expect(() => monitor.rollback('instabox')).toThrow(/alias/i)
  expect(box()).toEqual(draft)
})

it('pauses only when the probe fails against the current active Instabox target', async () => {
  await monitor.poll('instabox', true)
  read.mockRejectedValueOnce(new Error('secret'))
  await expect(monitor.probe({ ...box(), alias: 'different' }, true)).rejects.toThrow()
  expect(box().paused).toBe(false)
  expect(monitor.snapshot().health.instabox.connected).toBe(true)
  read.mockRejectedValueOnce(new Error('secret'))
  await expect(monitor.probe({ ...box(), alias: 'INSTABOX', interval: 30 }, true)).rejects.toThrow()
  expect(box()).toMatchObject({ paused: true, interval: 60 })
  expect(monitor.snapshot().health.instabox).toMatchObject({ connected: false, error: 'Koneksi SSH gagal' })
  await vi.advanceTimersByTimeAsync(180_000)
  expect(read).toHaveBeenCalledTimes(3)
})

it('does not turn an aborted probe into a connection error', async () => {
  await monitor.poll('instabox', true)
  read.mockRejectedValueOnce(new Error('aborted'))
  const pending = monitor.probe(box(), true)
  monitor.pause('instabox')
  await expect(pending).rejects.toThrow()
  expect(monitor.snapshot().health.instabox.error).toBeUndefined()
})

it('distinguishes missing review counts from known zeroes and partial data', async () => {
  for (const events of [[], [event('error', 'missing')], [event('review', 'found')]]) {
    const value = reading(events)
    value.sources.jigs.gap = true
    read.mockResolvedValueOnce(value)
    await monitor.poll('instabox', true)
  }
  await monitor.poll('instabox', true)
  expect(monitor.snapshot().history.map(s => s.reviews)).toEqual([{}, {}, { jigs: 1 }, { jigs: 0 }])
})

it('removes only the deleted server without interrupting another collection', async () => {
  await monitor.poll('lightsail')
  const pending = monitor.poll('instabox', true)
  store.removeAccount('gibrans')
  store.removeServer('lightsail')
  monitor.remove!('lightsail')
  await pending
  expect(read.mock.calls[1][2].aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(read).toHaveBeenCalledTimes(3)
  expect(monitor.snapshot().history.map(s => s.serverId)).toEqual(['instabox', 'instabox'])
})
