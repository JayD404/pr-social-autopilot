import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { migrateFinance } from './finance/schema.ts'
import {
  accountSchema, backupSchema, idSchema, preferencesSchema, serverSchema,
  type Account, type BackupV1, type Conflict, type Inventory, type Preferences, type Server,
} from '../shared/schema.ts'

export function openStore(path: string): Store {
  return new Store(path)
}

function conflicts(current: Inventory, incoming: BackupV1): Conflict[] {
  const serverIds = new Set(current.servers.map(s => s.id))
  const accountIds = new Set(current.accounts.map(a => a.id))
  const aliases = new Set(current.accounts.map(a => a.alias.toLowerCase()))
  const result: Conflict[] = []
  for (const { id } of incoming.servers) {
    if (serverIds.has(id)) result.push({ entity: 'server', field: 'id', value: id })
  }
  for (const { id, alias } of incoming.accounts) {
    if (accountIds.has(id)) result.push({ entity: 'account', field: 'id', value: id })
    if (aliases.has(alias.toLowerCase())) result.push({ entity: 'account', field: 'alias', value: alias })
  }
  return result
}

export class Store {
  readonly db: DatabaseSync
  private readonly previews = new Set<string>()

  constructor(path: string) {
    this.db = new DatabaseSync(path, { enableForeignKeyConstraints: true })
    try {
      this.transaction(() => {
        this.migrate()
        migrateFinance(this.db)
      })
    } catch (error) {
      this.close()
      throw error
    }
  }

  close() {
    if (this.db.isOpen) this.db.close()
  }

  // Settings can also include an inventory write in its own transaction.
  transaction<T>(write: () => T): T {
    this.db.exec('SAVEPOINT inventory_write')
    try {
      const result = write()
      this.db.exec('RELEASE inventory_write')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK TO inventory_write; RELEASE inventory_write')
      throw error
    }
  }

  private migrate() {
    const version = this.db.prepare('PRAGMA user_version').get()?.user_version
    if (version === 1) return
    if (version !== 0) throw new Error('Versi basis data tidak didukung.')
    this.db.exec(`
      CREATE TABLE servers (
        id TEXT PRIMARY KEY, label TEXT NOT NULL, kind TEXT NOT NULL, alias TEXT NOT NULL,
        interval INTEGER NOT NULL, paused INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE accounts (
        id TEXT PRIMARY KEY, alias TEXT NOT NULL UNIQUE COLLATE NOCASE, username TEXT NOT NULL,
        email TEXT NOT NULL, profile TEXT NOT NULL, serverId TEXT NOT NULL REFERENCES servers(id),
        notes TEXT NOT NULL, createdDate TEXT NOT NULL
      ) STRICT;
      CREATE TABLE preferences (
        id INTEGER PRIMARY KEY CHECK(id=1), timezone TEXT NOT NULL,
        cpu REAL NOT NULL, ram REAL NOT NULL, disk REAL NOT NULL
      ) STRICT;
      CREATE TABLE inventory_changes (
        revision INTEGER PRIMARY KEY, changedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        action TEXT NOT NULL, entityId TEXT NOT NULL
      ) STRICT;
      INSERT INTO preferences VALUES(1, 'Asia/Jakarta', 90, 90, 90);
      INSERT INTO servers VALUES
        ('instabox', 'Instabox', 'instabox', '', 60, 1),
        ('lightsail', 'Lightsail Sydney', 'lightsail', '', 60, 1);
      INSERT INTO accounts VALUES
        ('jigs', 'jigs', '', '', 'profile-prsocial', 'instabox', '', ''),
        ('jokowis', 'jokowis', '', '', 'profile-akun3', 'instabox', '', ''),
        ('gibrans', 'gibrans', '', '', 'profile-prsocial', 'lightsail', '', '');
      PRAGMA user_version = 1;
    `)
  }

  revision(): number {
    return Number(this.db.prepare('SELECT max(revision) AS revision FROM inventory_changes').get()?.revision ?? 0)
  }

  inventory(): Inventory {
    const accounts = this.db.prepare('SELECT * FROM accounts ORDER BY rowid').all()
    const servers = this.db.prepare('SELECT * FROM servers ORDER BY rowid').all()
    const preferences = this.db.prepare('SELECT timezone,cpu,ram,disk FROM preferences').get()
    return {
      accounts: accounts.map(row => accountSchema.parse(row)),
      servers: servers.map(row => serverSchema.parse({ ...row, paused: !!row.paused })),
      preferences: preferencesSchema.parse(preferences),
    }
  }

  private change(action: string, id: string, write: () => void) {
    this.transaction(() => {
      write()
      // Keep any saved inventory restorable through the 1 MiB JSON API.
      if (action === 'saveAccount' || action === 'saveServer') {
        const backup = backupSchema.parse(this.backup())
        if (Buffer.byteLength(JSON.stringify(backup)) > 1000_000) throw new Error('Inventaris terlalu besar.')
      }
      this.db.prepare('INSERT INTO inventory_changes(action,entityId) VALUES (?,?)').run(action, id)
    })
  }

  saveAccount(account: Account) {
    const a = accountSchema.parse(account)
    this.change('saveAccount', a.id, () => {
      this.db.prepare(`INSERT INTO accounts VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        alias=excluded.alias, username=excluded.username, email=excluded.email, profile=excluded.profile,
        serverId=excluded.serverId, notes=excluded.notes, createdDate=excluded.createdDate`)
        .run(a.id, a.alias, a.username, a.email, a.profile, a.serverId, a.notes, a.createdDate)
    })
  }

  saveServer(server: Server) {
    const s = serverSchema.parse(server)
    this.change('saveServer', s.id, () => {
      this.db.prepare(`INSERT INTO servers VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        label=excluded.label, kind=excluded.kind, alias=excluded.alias,
        interval=excluded.interval, paused=excluded.paused`)
        .run(s.id, s.label, s.kind, s.alias, s.interval, Number(s.paused))
    })
  }

  savePreferences(preferences: Preferences) {
    const p = preferencesSchema.parse(preferences)
    this.change('savePreferences', '1', () => {
      this.db.prepare('UPDATE preferences SET timezone=?, cpu=?, ram=?, disk=? WHERE id=1')
        .run(p.timezone, p.cpu, p.ram, p.disk)
    })
  }

  removeAccount(id: string) {
    this.change('removeAccount', idSchema.parse(id), () => {
      if (this.db.prepare('SELECT 1 FROM finance_revisions WHERE accountId=? LIMIT 1').get(id))
        throw new Error('Akun memiliki riwayat keuangan. Arsipkan akun sebagai gantinya.')
      this.db.prepare('DELETE FROM accounts WHERE id=?').run(id)
    })
  }

  removeServer(id: string) {
    this.change('removeServer', idSchema.parse(id), () => {
      this.db.prepare('DELETE FROM servers WHERE id=?').run(id)
    })
  }

  backup(): BackupV1 {
    const { accounts, servers, preferences } = this.inventory()
    return { version: 1, accounts, preferences,
      servers: servers.map(({ id, label, kind, interval }) => ({ id, label, kind, interval })) }
  }

  restore(input: unknown, mode: 'preview' | 'apply'): Conflict[] {
    const backup = backupSchema.parse(input)
    return this.transaction(() => {
      if (this.db.prepare('SELECT 1 FROM finance_batches LIMIT 1').get())
        throw new Error('Gunakan pemulihan dengan pemetaan akun untuk menjaga riwayat keuangan.')
      const revision = this.revision()
      const key = createHash('sha256').update(JSON.stringify([revision, backup])).digest('hex')
      const result = conflicts(this.inventory(), backup)
      if (mode === 'preview') {
        // HTTP owns ticket expiry and confirmation; retain only bounded fingerprints here.
        this.previews.delete(key)
        if (this.previews.size >= 128) this.previews.delete(this.previews.values().next().value!)
        this.previews.add(key)
        return result
      }
      if (mode !== 'apply' || !this.previews.has(key)) throw new Error('Pratinjau ulang sebelum mengganti inventaris.')
      this.previews.clear()
      this.change('replaceInventory', '', () => {
        this.db.exec('DELETE FROM accounts; DELETE FROM servers')
      })
      for (const server of backup.servers) this.saveServer({ ...server, paused: true, alias: '' })
      for (const account of backup.accounts) this.saveAccount(account)
      this.savePreferences(backup.preferences)
      return result
    })
  }
}
