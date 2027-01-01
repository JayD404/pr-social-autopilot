import { serverSchema, type Server } from '../shared/schema.ts'
import type { Health, Monitor, ProcessInfo, Reading, Sample } from '../shared/telemetry.ts'
import { createHistory } from './history.ts'
import { createObservations } from './observations.ts'
import { createIntent, retryDelay, type RecoveryPolicy } from './recovery.ts'
import { evaluateResources } from './resource-alerts.ts'
import { createSettings, requireWake } from './settings.ts'
import type { readHost } from './sources.ts'
import { assess, dollars, transition, type Reading as BalanceReading } from '../shared/balances.ts'
import type { RawBalance } from '../shared/balances.ts'
import type { Store } from './store.ts'

type Activity = ProcessInfo & {
  since: number; waitingUntil: number; lastRestart?: number; idle: boolean
}
type State = {
  connected: boolean | null
  error?: string
  failures?: number
  recovery?: Health['recovery']
  retryAt?: number
  counters?: { total: number; idle: number; uptime: number }
  processes: Map<string, Activity>
  balances: Record<string, BalanceReading>
  checkedAt?: number
}
const blank = (): State => ({ connected: null, processes: new Map(), balances: {} })
const sameTarget = (a: Server, b?: Server) => a.kind === b?.kind && a.alias.toLowerCase() === b.alias.toLowerCase()

export function createMonitor(store: Store, read: typeof readHost, policy: RecoveryPolicy = { enabled: false }): Monitor {
  const settings = createSettings(store)
  const history = createHistory(store)
  const observations = createObservations(store.db)
  const intent = createIntent(store.db, policy.enabled)
  const listeners = new Set<() => void>()
  const notify = () => listeners.forEach(fn => fn())
  const states = new Map<string, State>()
  const timers = new Map<string, NodeJS.Timeout>()
  const staleTimers = new Map<string, NodeJS.Timeout>()
  const active = new Map<string, AbortController>()
  let servers = store.inventory().servers
  let closed = false
  let schedulerAt: number | undefined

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
      state.failures = 0
      state.recovery = 'paused'
      state.retryAt = undefined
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
        observations.clear(server.id)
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
    const recent = state.checkedAt !== undefined && at - state.checkedAt < 2 * server.interval * 1000
    const compareProcesses = recent && state.connected === true
    if (recent && state.connected === false) history.alert(id, 'Koneksi server pulih')
    state.checkedAt = at
    state.counters = { total, idle, uptime }
    state.connected = true
    state.failures = 0
    state.recovery = 'active'
    state.retryAt = undefined
    state.error = undefined
    const sample: Sample = { serverId: id, at, cpu, ram, disk, uptime, reviews: Object.create(null) }
    if (reading.memory !== undefined) sample.memory = reading.memory
    evaluateResources(store.db, sample, server.interval, preferences, message => history.alert(id, message))
    const progress = history.progress(id)
    for (const account of accounts.filter(a => a.serverId === id)) {
      const key = account.id
      // Seed IDs match collector keys. Renaming an account must not reassign its logs.
      const source = Object.hasOwn(reading.sources, key) ? reading.sources[key] : undefined
      const info: Activity = state.processes.get(key) ?? {
        since: at, running: null, lastActivity: null, waitingUntil: 0, events: [], idle: false, ...progress.get(key),
      }
      state.processes.set(key, info)
      const previousRunning = info.running
      info.running = source?.running ?? null
      if (compareProcesses && previousRunning !== null && info.running !== null && previousRunning !== info.running) {
        history.alert(id, info.running ? 'Proses pulih' : 'Proses berhenti', key)
      }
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
          history.alert(id, event.message, key)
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
    state.balances ??= {}
    const balanceSettings = store.balanceSettings()
    const aboveMap = store.balanceAbove()
    const incoming = Object.entries(reading.balances ?? {})
    if (incoming.length) {
      const byName = new Map(incoming.map(([name, raw]) => [name.toLowerCase(), raw]))
      const status = (value: RawBalance['status']): BalanceReading['status'] => value === 'active' ? 'Aktif'
        : value === 'suspicious' ? 'Suspicious' : value === 'restricted' ? 'Restricted' : 'Tidak diketahui'
      for (const account of accounts.filter(a => a.serverId === id)) {
        const raw = byName.get(account.id.toLowerCase()) ?? byName.get(account.alias.toLowerCase())
        if (!raw) continue
        if (!/^\d{1,12}(?:\.\d{1,8})?$/.test(raw.balance)) continue
        const previousBalance = state.balances[account.id]
        if (previousBalance && previousBalance.at > raw.checkedAt) continue
        const next: BalanceReading = {
          amount: raw.balance, at: raw.checkedAt, checkedAt: raw.checkedAt, failed: false, status: status(raw.status),
        }
        state.balances[account.id] = next
        const threshold = balanceSettings.overrides[account.id] || balanceSettings.limit
        const row = assess(next, threshold, balanceSettings.minutes, at)
        const before = aboveMap[account.id] === true
        const change = transition(before, row)
        if (balanceSettings.enabled && change.notify) {
          history.alert(id, `Saldo ${account.alias} ${dollars(row.value)} mencapai batas ${dollars(row.limit)}`, account.id)
        }
        if (change.above !== before) {
          aboveMap[account.id] = change.above
          store.setBalanceAbove(account.id, change.above)
        }
      }
    }
    history.saveProgress(id, state.processes)
    return sample
  }

  function schedule(server: Server, delay = server.interval * 1000) {
    clearTimeout(timers.get(server.id))
    if (closed || server.paused) return
    const timer = setTimeout(() => {
      timers.delete(server.id)
      const current = settings.current(server.id)
      if (!current || current.paused || !sameTarget(server, current)) return
      schedulerAt = Date.now()
      if (active.has(server.id)) schedule(current)
      else void collect(current).catch(() => {
        // Never retry an Instabox wake or leak a rejected timer promise on local storage errors.
        if (current.kind === 'lightsail' && !closed && !timers.has(current.id)) schedule(current)
      })
    }, delay)
    timers.set(server.id, timer)
  }

  function failed(server: Server, received = false) {
    const { id } = server
    const state = states.get(id) ?? blank()
    const disconnected = !received && state.connected !== false
    state.connected = received ? null : false
    state.error = received ? 'Gagal menyimpan sampel lokal' : 'Koneksi SSH gagal'
    state.counters = undefined
    states.set(id, state)
    state.checkedAt = Date.now()
    if (server.kind === 'instabox') {
      // SSH failure isn't provider evidence. Never infer cooldown or renew wake consent.
      state.recovery = 'confirmation'
      clearTimeout(timers.get(id))
      timers.delete(id)
      try { store.saveServer({ ...server, paused: true }) }
      catch { state.error = 'Gagal menyimpan jeda. Pemantauan dihentikan.' }
    } else {
      state.failures = (state.failures ?? 0) + 1
      const delay = policy.enabled ? retryDelay(state.failures) : server.interval * 1000
      state.recovery = 'waiting'
      state.retryAt = Date.now() + delay
      schedule(server, delay)
    }
    try {
      const status = server.kind === 'instabox' ? (received ? 'paused' : 'failed-paused') : (received ? 'unknown' : 'down')
      observations.record(id, state.checkedAt, status, server.interval)
      if (disconnected) history.alert(id, 'Koneksi SSH terputus')
    } catch {
      state.error = 'Gagal menyimpan riwayat lokal. Periksa ruang penyimpanan panel.'
    }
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
      const pending = states.get(id)
      if (pending?.recovery === 'waiting') {
        pending.recovery = 'retrying'
        pending.retryAt = undefined
        notify()
        if (stale()) return
      }
      const reading = await read({ alias: server.alias, kind: server.kind }, history.cursors(id), controller.signal)
      if (stale()) return
      received = true
      const state = structuredClone(states.get(id) ?? blank())
      history.record(server, reading, fresh => {
        const sample = consume(server, fresh, state)
        observations.record(id, sample.at, 'up', server.interval)
        return sample
      })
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

  // Inventory alone is never permission to resume. No read-only Instabox adapter is available.
  const previous = history.samples()
  for (const server of servers) {
    const requested = intent.matches(server)
    const resume = requested && !server.paused && server.kind === 'lightsail'
    if (resume) schedule(server)
    else {
      if (!server.paused) store.saveServer({ ...server, paused: true })
      if (requested && server.kind === 'instabox') states.set(server.id, { ...blank(), recovery: 'confirmation' })
      else intent.forget(server.id)
    }
    observations.record(server.id, Date.now(), resume ? 'unknown' : 'paused', server.interval)
    const sample = previous.findLast(s => s.serverId === server.id)
    if (sample) markStaleLater(server, sample.at)
  }

  return {
    snapshot() {
      const inventory = store.inventory()
      const samples = history.samples()
      const health: Record<string, Health> = Object.create(null)
      const processes: Record<string, ProcessInfo> = Object.create(null)
      for (const { id, interval, paused } of inventory.servers) {
        const sample = samples.findLast(s => s.serverId === id)
        const connected = states.get(id)?.connected ?? null
        health[id] = {
          connected, sample, lastSuccess: sample?.at ?? null,
          stale: !!sample && Date.now() - sample.at >= 2 * interval * 1000,
          error: states.get(id)?.error,
          recovery: states.get(id)?.recovery ?? (paused ? 'paused' : 'active'),
          retryAt: states.get(id)?.retryAt,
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
      const balances: Record<string, BalanceReading> = Object.create(null)
      for (const server of inventory.servers) Object.assign(balances, states.get(server.id)?.balances ?? {})
      return { ...inventory, history: samples, health, processes, alerts: history.alerts(), balances,
        balanceSettings: store.balanceSettings(), schedulerAt }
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
      if (server.paused) {
        store.saveServer({ ...server, paused: false })
        observations.record(id, Date.now(), 'unknown', server.interval)
      }
      intent.remember(server)
      await collect({ ...server, paused: false })
    },
    pause(id) {
      const server = settings.current(id)
      if (!server) throw new Error('Server tidak ditemukan.')
      stop(id)
      intent.forget(id)
      if (!server.paused) store.saveServer({ ...server, paused: true })
      observations.record(id, Date.now(), 'paused', server.interval)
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
      if (server.paused) intent.forget(server.id)
      else {
        intent.remember(server)
        const state = states.get(server.id)
        if (state) state.recovery = 'active'
      }
      observations.record(server.id, Date.now(), server.paused ? 'paused' : 'unknown', server.interval)
      schedule(server)
      notify()
    },
    rollback(id) {
      settings.rollback(id)
      stop(id)
      intent.forget(id)
      synchronize()
      observations.record(id, Date.now(), 'paused', settings.current(id)!.interval)
      notify()
    },
    remove(id) {
      stop(id)
      intent.forget(id)
      settings.remove(id)
      synchronize()
      notify()
    },
    reset() {
      intent.clear()
      for (const id of new Set([...active.keys(), ...timers.keys(), ...states.keys()])) stop(id)
      settings.reset()
      synchronize()
      for (const server of servers) {
        if (!server.paused) store.saveServer({ ...server, paused: true })
        observations.record(server.id, Date.now(), 'paused', server.interval)
      }
      notify()
    },
    close() {
      if (closed) return
      closed = true
      listeners.clear()
      for (const timer of staleTimers.values()) clearTimeout(timer)
      staleTimers.clear()
      for (const id of [...active.keys(), ...timers.keys()]) stop(id)
      for (const server of store.inventory().servers) observations.record(server.id, Date.now(), 'unknown', server.interval)
    },
  }
}
