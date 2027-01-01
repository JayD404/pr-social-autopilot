import { randomUUID } from 'node:crypto'
import type { Server } from '../shared/schema.ts'
import type { Alert, CursorMap, Reading, Sample } from '../shared/telemetry.ts'
import type { Store } from './store.ts'

const retention = 7 * 86400_000
type Progress = { lastActivity: number | null; waitingUntil: number; lastRestart?: number }

export function createHistory({ db }: Store) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS monitor_samples (server TEXT, at INTEGER, sample TEXT);
    CREATE TABLE IF NOT EXISTS monitor_pressure (
      server TEXT, metric TEXT, at INTEGER, count INTEGER, active INTEGER, PRIMARY KEY(server, metric)
    );
    CREATE INDEX IF NOT EXISTS monitor_time ON monitor_samples(at);
    CREATE TABLE IF NOT EXISTS monitor_cursor (server TEXT PRIMARY KEY, cursors TEXT);
    CREATE TABLE IF NOT EXISTS monitor_progress (server TEXT PRIMARY KEY, progress TEXT);
    CREATE TABLE IF NOT EXISTS monitor_seen (
      server TEXT, source TEXT, position TEXT, at INTEGER, PRIMARY KEY(server,source,position)
    );
    CREATE INDEX IF NOT EXISTS monitor_seen_time ON monitor_seen(at);
    CREATE TABLE IF NOT EXISTS monitor_alerts (
      id TEXT PRIMARY KEY, server TEXT, account TEXT, message TEXT, at INTEGER, acknowledged INTEGER
    );
  `)
  function purge() {
    const cutoff = Date.now() - retention
    db.prepare('DELETE FROM monitor_samples WHERE at < ?').run(cutoff)
    db.prepare('DELETE FROM monitor_seen WHERE at < ?').run(cutoff)
  }
  purge()

  return {
    cursors(id: string): CursorMap {
      const row = db.prepare('SELECT cursors FROM monitor_cursor WHERE server=?').get(id)
      return row ? JSON.parse(String(row.cursors)) : {}
    },
    progress(id: string): Map<string, Progress> {
      const row = db.prepare('SELECT progress FROM monitor_progress WHERE server=?').get(id)
      return new Map(row ? JSON.parse(String(row.progress)) : [])
    },
    saveProgress(id: string, processes: Map<string, Progress>) {
      // Persist only timestamps: never serialize a process's event buffer.
      const progress = Array.from(processes, ([key, { lastActivity, waitingUntil, lastRestart }]) =>
        [key, { lastActivity, waitingUntil, lastRestart }])
      db.prepare('INSERT OR REPLACE INTO monitor_progress VALUES (?,?)').run(id, JSON.stringify(progress))
    },
    // The cursor, event identities, alerts and sample must advance together.
    record(server: Server, reading: Reading, consume: (fresh: Reading) => Sample) {
      db.exec('SAVEPOINT collect')
      try {
        purge()
        const seen = db.prepare('INSERT OR IGNORE INTO monitor_seen VALUES (?,?,?,?)')
        const sources = Object.fromEntries(Object.entries(reading.sources).map(([name, source]) => [name, {
          ...source, events: source.events.filter(e => seen.run(server.id, name, e.id, Date.now()).changes),
        }]))
        const sample = consume({ ...reading, sources })
        db.prepare('INSERT INTO monitor_samples VALUES (?,?,?)').run(server.id, sample.at, JSON.stringify(sample))
        db.prepare('INSERT OR REPLACE INTO monitor_cursor VALUES (?,?)').run(server.id, JSON.stringify(reading.cursors))
        db.exec('RELEASE collect')
      } catch (error) {
        db.exec('ROLLBACK TO collect; RELEASE collect')
        throw error
      }
    },
    samples(): Sample[] {
      return db.prepare('SELECT sample FROM monitor_samples WHERE at >= ? ORDER BY at').all(Date.now() - retention)
        .map(row => JSON.parse(String(row.sample)))
    },
    alert(server: string, message: string, account?: string) {
      db.prepare('INSERT INTO monitor_alerts VALUES (?,?,?,?,?,0)').run(randomUUID(), server, account ?? null, message, Date.now())
    },
    alerts(): Alert[] {
      return db.prepare('SELECT * FROM monitor_alerts ORDER BY at DESC').all().map(row => ({
        id: String(row.id), serverId: String(row.server), message: String(row.message),
        ...(row.account === null ? {} : { accountId: String(row.account) }),
        at: Number(row.at), read: Boolean(row.acknowledged),
      }))
    },
    ack(id: string) {
      db.prepare('UPDATE monitor_alerts SET acknowledged=1 WHERE id=?').run(id)
    },
    clear(id: string) {
      for (const table of ['monitor_samples', 'monitor_seen', 'monitor_cursor', 'monitor_progress', 'monitor_alerts', 'monitor_pressure']) {
        db.prepare(`DELETE FROM ${table} WHERE server=?`).run(id)
      }
    },
  }
}
