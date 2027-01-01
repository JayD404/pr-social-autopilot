import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMonitor } from '../server/monitor.ts'
import { openStore } from '../server/store.ts'
import type { Monitor, Reading } from '../shared/telemetry.ts'
import type { readHost } from '../server/sources.ts'

const sample: Reading = { cpuTotal: 2, cpuIdle: 1, uptime: 10, ram: 25, disk: 30, sources: {}, cursors: {} }
const read = vi.fn<typeof readHost>()
let store: ReturnType<typeof openStore>
let monitor: Monitor
const light = 'lightsail'
function restart(enabled = true) {
  monitor.close()
  read.mockClear()
  monitor = createMonitor(store, read, { enabled })
}

beforeEach(() => {
  vi.useFakeTimers()
  read.mockReset().mockResolvedValue(sample)
  store = openStore(':memory:')
  for (const server of store.inventory().servers) store.saveServer({ ...server, alias: server.id, paused: false })
  monitor = createMonitor(store, read, { enabled: true })
})
afterEach(() => {
  monitor.close()
  store.close()
  vi.useRealTimers()
})

it('requires explicit intent and resumes only Lightsail, not an unknown Instabox', async () => {
  await vi.advanceTimersByTimeAsync(120_000)
  expect(read).not.toHaveBeenCalled()
  await monitor.poll(light)
  await monitor.poll('instabox', true)
  restart()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(read.mock.calls.map(([target]) => target.kind)).toEqual(['lightsail'])
  expect(monitor.snapshot().health.instabox.recovery).toBe('confirmation')
  await expect(monitor.poll('instabox')).rejects.toThrow()
})

it('backs off, caps retries and resets on success', async () => {
  read.mockRejectedValue(new Error())
  await monitor.poll(light)
  for (const seconds of [30, 60, 120, 240, 300, 300]) {
    expect(monitor.snapshot().health[light]).toMatchObject({ recovery: 'waiting', retryAt: Date.now() + seconds * 1000 })
    read.mockClear()
    await vi.advanceTimersByTimeAsync(seconds * 1000 - 1)
    expect(read).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(read).toHaveBeenCalledTimes(1)
  }
  read.mockResolvedValueOnce(sample)
  await vi.advanceTimersByTimeAsync(300_000)
  expect(monitor.snapshot().health[light].recovery).toBe('active')
  await vi.advanceTimersByTimeAsync(60_000)
  expect(monitor.snapshot().health[light].retryAt).toBe(Date.now() + 30_000)
})

it('cancels a single in-flight retry and discards its late result', async () => {
  let finish!: (value: Reading) => void
  read.mockRejectedValueOnce(new Error()).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  await monitor.poll(light)
  await vi.advanceTimersByTimeAsync(30_000)
  await monitor.poll(light)
  expect(read).toHaveBeenCalledTimes(2)
  expect(monitor.snapshot().health[light].recovery).toBe('retrying')
  monitor.pause(light)
  expect(read.mock.calls[1][2].aborted).toBe(true)
  finish(sample)
  await vi.advanceTimersByTimeAsync(300_000)
  expect(monitor.snapshot().history).toEqual([])
  expect(read).toHaveBeenCalledTimes(2)
})

it.each(['pause', 'restore', 'offline', 'reprovision'])('invalidates backoff and intent on %s', async action => {
  read.mockRejectedValueOnce(new Error())
  await monitor.poll(light)
  read.mockClear()
  if (action === 'pause') monitor.pause(light)
  if (action === 'restore') monitor.reset()
  if (action === 'offline') restart(false)
  if (action === 'reprovision') {
    const server = store.inventory().servers.find(s => s.id === light)!
    store.saveServer({ ...server, alias: 'replacement' })
  }
  await vi.advanceTimersByTimeAsync(300_000)
  expect(read).not.toHaveBeenCalled()
  restart()
  await vi.advanceTimersByTimeAsync(300_000)
  expect(read).not.toHaveBeenCalled()
})

it('never interprets failed Instabox SSH as permission to reconnect', async () => {
  read.mockRejectedValueOnce(new Error())
  await monitor.poll('instabox', true)
  read.mockClear()
  await vi.advanceTimersByTimeAsync(600_000)
  expect(read).not.toHaveBeenCalled()
  expect(monitor.snapshot().health.instabox.recovery).toBe('confirmation')
})

it('keeps a scheduled retry alive when both sample and failure recording fail', async () => {
  await monitor.poll(light)
  store.db.exec(`CREATE TRIGGER stop_writes BEFORE INSERT ON observations BEGIN SELECT RAISE(ABORT, 'disk full'); END`)
  await vi.advanceTimersByTimeAsync(60000)
  expect(monitor.snapshot().health[light].error).toContain('riwayat lokal')
  store.db.exec('DROP TRIGGER stop_writes')
  await vi.advanceTimersByTimeAsync(30000)
  expect(monitor.snapshot().health[light].connected).toBe(true)
})

it('preserves memory and emits one sanitized warning and one alert per observed process transition', async () => {
  const memory = { total: 400, used: 100, swapTotal: 0, swapUsed: 0 }
  const message = 'Verifikasi akun diperlukan'
  for (const running of [true, false, false, true, true, null, false]) {
    read.mockResolvedValueOnce({ ...sample, memory, sources: { jigs: { running, events: [
      { id: 'verification', at: Date.now(), type: 'warning', level: 'warn', message },
    ] } } })
    await monitor.poll('instabox', true)
  }
  const snapshot = monitor.snapshot()
  expect(snapshot.health.instabox.sample?.memory).toEqual(memory)
  expect(snapshot.alerts.filter(a => a.accountId === 'jigs').map(a => a.message).sort())
    .toEqual([message, 'Proses berhenti', 'Proses pulih'].sort())
})

it('reports recovery once after a failure, but not after a pause or stale gap', async () => {
  read.mockRejectedValueOnce(new Error())
  await monitor.poll(light)
  await vi.advanceTimersByTimeAsync(90_000)
  expect(monitor.snapshot().alerts.filter(a => a.message.includes('pulih'))).toHaveLength(1)
  read.mockRejectedValueOnce(new Error())
  await monitor.poll(light)
  monitor.pause(light)
  await monitor.poll(light)
  read.mockRejectedValueOnce(new Error())
  await monitor.poll(light)
  vi.setSystemTime(Date.now() + 120_000)
  await monitor.poll(light)
  expect(monitor.snapshot().alerts.filter(a => a.message.includes('pulih'))).toHaveLength(1)
})
