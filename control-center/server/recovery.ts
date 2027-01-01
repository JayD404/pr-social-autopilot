import type { DatabaseSync } from 'node:sqlite'
import type { Server } from '../shared/schema.ts'

export type ProviderState = 'active' | 'cooldown' | 'unknown'
export type RecoveryPolicy = { enabled: boolean }

export function retryDelay(failures: number): number {
  return Math.min(300_000, 30_000 * 2 ** Math.max(0, failures - 1))
}

export function createIntent(db: DatabaseSync, enabled: boolean) {
  db.exec(`CREATE TABLE IF NOT EXISTS monitor_intent (
    id TEXT PRIMARY KEY REFERENCES servers(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, alias TEXT NOT NULL
  ) STRICT;
  CREATE TRIGGER IF NOT EXISTS monitor_reprovision AFTER UPDATE OF alias,kind ON servers
  WHEN NEW.alias <> OLD.alias OR NEW.kind <> OLD.kind
  BEGIN DELETE FROM monitor_intent WHERE id=OLD.id; END`)
  const clear = () => db.exec('DELETE FROM monitor_intent')
  if (!enabled) clear()
  return {
    clear,
    forget(id: string) {
      db.prepare('DELETE FROM monitor_intent WHERE id=?').run(id)
    },
    remember({ id, kind, alias }: Server) {
      if (enabled && alias) db.prepare('INSERT OR REPLACE INTO monitor_intent VALUES (?,?,?)').run(id, kind, alias)
    },
    matches({ id, kind, alias }: Server) {
      return enabled && !!db.prepare('SELECT 1 FROM monitor_intent WHERE id=? AND kind=? AND alias=?').get(id, kind, alias)
    },
  }
}
