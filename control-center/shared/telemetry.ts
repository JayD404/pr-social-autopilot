import type { Inventory, Server } from './schema.ts'
import type { BalanceSettings, RawBalance, Reading as BalanceReading } from './balances.ts'

export type Target = Pick<Server, 'kind' | 'alias'>
export type CursorMap = Record<string, string>
export type LogEvent = {
  id: string
  at: number
  level: 'info' | 'warn' | 'error'
  message: string
  type: 'review' | 'wait' | 'warning' | 'restart' | 'activity' | 'error' | 'other'
  waitSeconds?: number
}
export type Memory = { total: number; used: number; swapTotal: number; swapUsed: number }
export type Reading = {
  memory?: Memory
  cpuTotal: number
  cpuIdle: number
  ram: number
  disk: number
  uptime: number
  cursors: CursorMap
  balances?: Record<string, RawBalance>
  sources: Record<string, { running: boolean | null; events: LogEvent[]; gap?: boolean }>
}
export type Sample = {
  memory?: Memory
  serverId: string
  at: number
  cpu: number | null
  ram: number
  disk: number
  uptime: number
  reviews: Record<string, number>
}
export type Health = {
  recovery?: 'waiting' | 'retrying' | 'paused' | 'active' | 'confirmation'
  retryAt?: number
  connected: boolean | null
  stale: boolean
  lastSuccess: number | null
  error?: string
  sample?: Sample
}
export type ProcessInfo = {
  running: boolean | null
  lastActivity: number | null
  reason?: string
  events: LogEvent[]
}
export type Alert = {
  id: string
  serverId: string
  accountId?: string
  message: string
  at: number
  read: boolean
}
export type Snapshot = Inventory & {
  schedulerAt?: number
  health: Record<string, Health>
  processes: Record<string, ProcessInfo>
  alerts: Alert[]
  history: Sample[]
  balances: Record<string, BalanceReading>
  balanceSettings: BalanceSettings
}
export type ServerDraft = Server
export interface Monitor {
  snapshot(): Snapshot
  subscribe(fn: () => void): () => void
  poll(id: string, confirmWake?: boolean): Promise<void>
  pause(id: string): void
  ack(id: string): void
  probe(draft: ServerDraft, confirmWake?: boolean): Promise<string>
  apply(draft: ServerDraft, ticket: string, confirmWake?: boolean): void
  rollback(id: string): void
  remove(id: string): void
  /** Called after a committed restore to invalidate collectors. */
  reset(): void
  close(): void
}
