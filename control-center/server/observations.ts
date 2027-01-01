import type { DatabaseSync } from 'node:sqlite'
import { availability, type Observation } from '../shared/availability.ts'
import type { Snapshot } from '../shared/telemetry.ts'
import { systemHealth, readEvidence } from './system-health.ts'

const day = 86400000
// The longest allowed poll interval is 900 seconds. Keep boundary checks that
// can still overlap the window, including any intervening shutdown markers.
const retention = 7 * day + 900 * 2000

export function createObservations(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS observations (
    server_id TEXT NOT NULL, at INTEGER NOT NULL, state TEXT NOT NULL, interval INTEGER NOT NULL,
    PRIMARY KEY (server_id, at)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS observations_time ON observations(at)`)
  const write = db.prepare('INSERT OR REPLACE INTO observations(server_id, at, state, interval) VALUES (?, ?, ?, ?)')
  // Keep one predecessor for a pause spanning the entire retention window.
  const prune = db.prepare(`DELETE FROM observations WHERE server_id=? AND at <= ? AND
    (state NOT IN ('paused','failed-paused') OR at < (SELECT max(at) FROM observations WHERE server_id=? AND at <= ?))`)
  const clear = db.prepare('DELETE FROM observations WHERE server_id = ?')
  return {
    record(id: string, atMs: number, state: Observation['state'], intervalSeconds: number) {
      write.run(id, atMs, state, intervalSeconds)
      prune.run(id, atMs - retention, id, atMs - retention)
    },
    clear(id: string) { clear.run(id) },
  }
}

export function operationsReport(db: DatabaseSync, snapshot: Snapshot, metadataFile?:string) {
  const at = Date.now()
  const checks = db.prepare('SELECT at, state, interval FROM observations WHERE server_id = ? AND at <= ? ORDER BY at')
  const servers = Object.fromEntries(snapshot.servers.map(({ id }) => {
    const rows = checks.all(id, at) as Observation[]
    return [id, {
      day: availability(rows, at - day, at, 24),
      week: availability(rows, at - 7 * day, at, 28),
    }]
  }))
  return { at, servers, system: systemHealth(db, snapshot,readEvidence(metadataFile,at)) }
}

export type OperationsReport = ReturnType<typeof operationsReport>
