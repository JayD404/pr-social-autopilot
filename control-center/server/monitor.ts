import { serverSchema, type Server } from '../shared/schema.ts'
import type { Health, Monitor, ProcessInfo, Reading, Sample } from '../shared/telemetry.ts'
import { createHistory } from './history.ts'
import { createSettings, requireWake } from './settings.ts'
import type { readHost } from './sources.ts'
import type { Store } from './store.ts'

type Activity = ProcessInfo & {
  since: number; waitingUntil: number; lastRestart?: number; idle: boolean
}
type State = {
  connected: boolean | null
  error?: string
  counters?: { total: number; idle: number; uptime: number }
  processes: Map<string, Activity>
  high: Set<string>
}
const blank = (): State => ({ connected: null, processes: new Map(), high: new Set() })
const sameTarget = (a: Server, b?: Server) => a.kind === b?.kind && a.alias.toLowerCase() === b.alias.toLowerCase()

export function createMonitor(store: Store, read: typeof readHost): Monitor {
  const settings = createSettings(store)
  const history = createHistory(store)
  const listeners = new Set<() => void>()
  const notify = () => listeners.forEach(fn => fn())
  const states = new Map<string, State>()
  const timers = new Map<string, NodeJS.Timeout>()
  const staleTimers = new Map<string, NodeJS.Timeout>()
  const active = new Map<string, AbortController>()
  let servers = store.inventory().servers
  let closed = false

  // A paused or disconnected host may never send another sample to trigger SSE.
  function markStaleLater(server: Server, at: number) {
    clearTimeout(staleTimers.get(server.id))
    const delay = at + 2 * server.interval * 1000 - Date.now()
    if (delay > 0) staleTimers.set(server.id, setTimeout(() => {
      staleTimers.delete(server.id)
      notify()
    }, delay))
  }

  function stop(id: string) {
    clearTimeout(timers.get(id))
    timers.delete(id)
    active.get(id)?.abort()
    const state = states.get(id)
    if (state) {
      state.connected = null
      state.error = undefined
      state.counters = undefined
    }
  }

  function synchronize() {
    const next = store.inventory().servers
    for (const server of servers) {
      const after = next.find(s => s.id === server.id)
      if (!sameTarget(server, after)) {
        clearTimeout(staleTimers.get(server.id))
        staleTimers.delete(server.id)
        history.clear(server.id)
        states.delete(server.id)
      }
    }
    servers = next
  }

  function consume(server: Server, reading: Reading, state: State): Sample {
    const { id } = server
    const { preferences, accounts } = store.inventory()
    const at = Date.now()
    const previous = state.counters
    const { cpuTotal: total, cpuIdle: idle, ram, disk, uptime } = reading
    let cpu = null
    if (previous && uptime >= previous.uptime && total > previous.total && idle >= previous.idle) {
      const busy = 1 - (idle - previous.idle) / (total - previous.total)
      if (busy >= 0) cpu = Math.round(busy * 1000) / 10
    }
    state.counters = { total, idle, uptime }
    state.connected = true
    state.error = undefined
    const sample: Sample = { serverId: id, at, cpu, ram, disk, uptime, reviews: Object.create(null) }
    for (const metric of ['cpu', 'ram', 'disk'] as const) {
      const value = sample[metric]
      if (value !== null && value >= preferences[metric]) {
        if (!state.high.has(metric)) history.alert(id, `${metric.toUpperCase()} mencapai ambang ${preferences[metric]}%`)
        state.high.add(metric)
      } else state.high.delete(metric)
    }
    const progress = history.progress(id)
    for (const account of accounts.filter(a => a.serverId === id)) {
      const key = account.id
      // Seed IDs match collector keys. Renaming an account must not reassign its logs.
      const source = Object.hasOwn(reading.sources, key) ? reading.sources[key] : undefined
      const info: Activity = state.processes.get(key) ?? {
        since: at, running: null, lastActivity: null, waitingUntil: 0, events: [], idle: false, ...progress.get(key),
      }
      state.processes.set(key, info)
      info.running = source?.running ?? null
      info.reason = info.running === null ? 'Sumber tidak tersedia' : source?.gap ? 'Log terpotong atau dirotasi' : undefined
      if (!source) continue
      if (!source.gap || source.events.some(e => e.type !== 'error')) sample.reviews[key] = 0
      info.events = [...info.events, ...source.events].slice(-200)
      for (const event of source.events) {
        if (event.type === 'review' || event.type === 'activity') {
          if (event.type === 'review') sample.reviews[key]++
          info.lastActivity = event.at
          info.waitingUntil = 0
          info.idle = false
        } else if (event.type === 'wait') {
          info.waitingUntil = event.at + (event.waitSeconds ?? 0) * 1000
        } else if (event.type === 'warning') {
          history.alert(id, 'Periksa login atau verifikasi', key)
        } else if (event.type === 'restart') {
          if (info.lastRestart !== undefined && Math.abs(event.at - info.lastRestart) <= 15 * 60_000) {
            history.alert(id, 'Runner dimulai ulang berulang kali', key)
          }
          info.lastRestart = event.at
        }
      }
      if (info.running === false) info.reason = info.events.findLast(e => ['error', 'warning'].includes(e.type))?.message ?? 'Proses tidak aktif'
      if (info.running && !source.gap && at >= info.waitingUntil && at - (info.lastActivity ?? info.since) >= 15 * 60_000) {
        if (!info.idle) history.alert(id, 'Belum ada aktivitas baru', key)
        info.idle = true
        info.reason = 'Belum ada aktivitas baru'
      }
    }
    history.saveProgress(id, state.processes)
    return sample
  }

  function schedule(server: Server) {
    clearTimeout(timers.get(server.id))
    if (closed || server.paused) return
    const timer = setTimeout(() => {
      timers.delete(server.id)
      const current = settings.current(server.id)
      if (!current || current.paused || !sameTarget(server, current)) return
      if (active.has(server.id)) schedule(current)
      else void collect(current)
    }, server.interval * 1000)
    timers.set(server.id, timer)
  }

  function failed(server: Server, received = false) {
    const { id } = server
    const state = states.get(id) ?? blank()
    state.connected = received ? null : false
    state.error = received ? 'Gagal menyimpan sampel lokal' : 'Koneksi SSH gagal'
    state.counters = undefined
    states.set(id, state)
    if (server.kind === 'instabox') {
      clearTimeout(timers.get(id))
      timers.delete(id)
      store.saveServer({ ...server, paused: true })
    } else schedule(server)
  }

  async function collect(server: Server) {
    const { id } = server
    if (closed || active.has(id)) return
    clearTimeout(timers.get(id))
    const controller = new AbortController()
    active.set(id, controller)
    const before = settings.version(id)
    const stale = () => controller.signal.aborted || before !== settings.version(id)
    let received = false
    try {
      const reading = await read({ alias: server.alias, kind: server.kind }, history.cursors(id), controller.signal)
      if (stale()) return
      received = true
      const state = structuredClone(states.get(id) ?? blank())
      history.record(server, reading, fresh => consume(server, fresh, state))
      states.set(id, state)
      markStaleLater(server, Date.now())
      schedule(server)
    } catch {
      if (stale()) return
      failed(server, received)
    } finally {
      active.delete(id)
      if (!closed && !controller.signal.aborted) notify()
    }
  }

  // A new local session always starts offline, even after an unclean exit.
  const previous = history.samples()
  for (const server of servers) {
    if (!server.paused) store.saveServer({ ...server, paused: true })
    const sample = previous.findLast(s => s.serverId === server.id)
    if (sample) markStaleLater(server, sample.at)
  }

  return {
    snapshot() {
      const inventory = store.inventory()
      const samples = history.samples()
      const health: Record<string, Health> = Object.create(null)
      const processes: Record<string, ProcessInfo> = Object.create(null)
      for (const { id, interval } of inventory.servers) {
        const sample = samples.findLast(s => s.serverId === id)
        const connected = states.get(id)?.connected ?? null
        health[id] = {
          connected, sample, lastSuccess: sample?.at ?? null,
          stale: !!sample && Date.now() - sample.at >= 2 * interval * 1000,
          error: states.get(id)?.error,
        }
      }
      for (const { serverId, id } of inventory.accounts) {
        const info = states.get(serverId)?.processes.get(id)
        const live = health[serverId]?.connected && !health[serverId].stale
        processes[id] = {
          running: live ? info?.running ?? null : null, lastActivity: info?.lastActivity ?? null,
          events: info?.events ?? [], reason: live ? info?.reason : undefined,
        }
      }
      return { ...inventory, history: samples, health, processes, alerts: history.alerts() }
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    async poll(id, confirmWake) {
      const server = settings.current(id)
      if (closed || !server?.alias) throw new Error('Atur alias SSH terlebih dahulu.')
      requireWake(server, confirmWake)
      if (active.has(id)) return
      if (server.paused) store.saveServer({ ...server, paused: false })
      await collect({ ...server, paused: false })
    },
    pause(id) {
      const server = settings.current(id)
      if (!server) throw new Error('Server tidak ditemukan.')
      stop(id)
      if (!server.paused) store.saveServer({ ...server, paused: true })
      notify()
    },
    ack(id) {
      history.ack(id)
      notify()
    },
    async probe(draft, confirmWake) {
      const server = serverSchema.parse(draft)
      requireWake(server, confirmWake)
      const { id, alias, kind } = server
      if (closed || !alias || active.has(id)) throw new Error('Koneksi belum dapat diuji.')
      settings.checkAlias(server)
      const before = settings.version(id)
      const controller = new AbortController()
      active.set(id, controller)
      try {
        await read({ alias, kind }, {}, controller.signal)
      } catch {
        if (!controller.signal.aborted && kind === 'instabox' && before === settings.version(id)) {
          const current = settings.current(id)
          if (current && !current.paused && sameTarget(server, current)) {
            failed(current)
            notify()
          }
        }
        throw new Error('Uji koneksi gagal. Periksa konfigurasi dan uji ulang.')
      } finally {
        active.delete(id)
      }
      if (controller.signal.aborted) throw new Error('Uji koneksi dibatalkan.')
      settings.checkAlias(server)
      return settings.issue(server, before)
    },
    apply(draft, ticket, confirmWake) {
      const server = serverSchema.parse(draft)
      if (!server.paused) requireWake(server, confirmWake)
      settings.apply(server, ticket)
      stop(server.id)
      synchronize()
      schedule(server)
      notify()
    },
    rollback(id) {
      settings.rollback(id)
      stop(id)
      synchronize()
      notify()
    },
    remove(id) {
      stop(id)
      settings.remove(id)
      synchronize()
      notify()
    },
    reset() {
      for (const id of new Set([...active.keys(), ...timers.keys(), ...states.keys()])) stop(id)
      settings.reset()
      synchronize()
      for (const server of servers) schedule(server)
      notify()
    },
    close() {
      closed = true
      listeners.clear()
      for (const timer of staleTimers.values()) clearTimeout(timer)
      staleTimers.clear()
      for (const id of [...active.keys(), ...timers.keys()]) stop(id)
    },
  }
}
