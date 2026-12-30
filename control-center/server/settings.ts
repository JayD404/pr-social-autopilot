import { randomUUID } from 'node:crypto'
import type { Server } from '../shared/schema.ts'
import type { Store } from './store.ts'

export function requireWake(server: Server, confirmed?: boolean) {
  if (server.kind === 'instabox' && confirmed !== true) {
    throw new Error('Konfirmasi bahwa SSH dapat membangunkan Instabox.')
  }
}

function key({ id, kind, alias, label, interval, paused }: Server) {
  return JSON.stringify([id, kind, alias, label, interval, paused])
}

export function createSettings(store: Store) {
  const { db } = store
  db.exec(`CREATE TABLE IF NOT EXISTS monitor_config (
    id TEXT PRIMARY KEY, version INTEGER NOT NULL, current TEXT NOT NULL, previous TEXT
  )`)
  const tickets = new Map<string, { serverId: string; draft: string; version: string; expires: number }>()
  const current = (id: string) => store.inventory().servers.find(s => s.id === id)
  const record = (id: string) => db.prepare('SELECT * FROM monitor_config WHERE id=?').get(id)
  function version(id: string) {
    const server = current(id)
    return JSON.stringify([record(id)?.version ?? 0, server && key(server)])
  }

  function checkAlias({ id, alias }: Server) {
    if (store.inventory().servers.some(s => s.id !== id && s.alias.toLowerCase() === alias.toLowerCase())) {
      throw new Error('Alias SSH sudah digunakan oleh server lain.')
    }
  }

  function save(server: Server, previous?: Server) {
    db.exec('SAVEPOINT change_config')
    try {
      checkAlias(server)
      store.saveServer(server)
      db.prepare(`INSERT INTO monitor_config VALUES (?,1,?,?) ON CONFLICT(id) DO UPDATE SET
        version=version+1,current=excluded.current,previous=excluded.previous`)
        .run(server.id, key({ ...server, paused: true }), previous?.alias ? JSON.stringify(previous) : null)
      db.exec('RELEASE change_config')
    } catch (error) {
      db.exec('ROLLBACK TO change_config; RELEASE change_config')
      throw error
    }
  }

  return {
    current, version, checkAlias,
    issue(server: Server, before: string) {
      if (before !== version(server.id)) throw new Error('Konfigurasi berubah. Uji ulang koneksi.')
      for (const [id, item] of tickets) if (item.expires <= Date.now()) tickets.delete(id)
      const ticket = randomUUID()
      tickets.set(ticket, { serverId: server.id, draft: key(server), version: before, expires: Date.now() + 300_000 })
      return ticket
    },
    apply(server: Server, ticket: string) {
      const item = tickets.get(ticket)
      tickets.delete(ticket)
      if (!item || item.expires <= Date.now() || item.draft !== key(server) || item.version !== version(server.id)) {
        throw new Error('Uji ulang koneksi sebelum menerapkan konfigurasi.')
      }
      save(server, current(server.id))
    },
    rollback(id: string) {
      const row = record(id)
      const server = current(id)
      if (!server || !row?.previous || row.current !== key({ ...server, paused: true })) {
        throw new Error('Belum ada konfigurasi sebelumnya.')
      }
      save({ ...JSON.parse(String(row.previous)), paused: true }, server)
    },
    remove(id: string) {
      for (const [ticket, item] of tickets) if (item.serverId === id) tickets.delete(ticket)
      db.prepare('DELETE FROM monitor_config WHERE id=?').run(id)
    },
    reset() {
      tickets.clear()
      for (const row of db.prepare('SELECT id,current FROM monitor_config').all()) {
        const server = current(String(row.id))
        if (!server || row.current !== key({ ...server, paused: true })) {
          db.prepare('DELETE FROM monitor_config WHERE id=?').run(row.id)
        }
      }
    },
  }
}
