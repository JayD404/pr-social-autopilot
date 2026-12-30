import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { openStore, type Store } from '../server/store'

const stores: Store[] = []
function open(path = ':memory:') {
  const store = openStore(path)
  stores.push(store)
  return store
}
afterEach(() => {
  for (const store of stores.splice(0)) store.close()
})

test('seeds only on migration, not when the inventory is empty', () => {
  const dir = mkdtempSync(join(tmpdir(), 'control-center-'))
  try {
    const path = join(dir, 'inventory.sqlite')
    const store = open(path)
    const { accounts, servers } = store.inventory()
    expect(accounts.map(a => a.alias).sort()).toEqual(['gibrans', 'jigs', 'jokowis'])
    expect(accounts.every(a => a.username === '')).toBe(true)
    expect(accounts.find(a => a.alias === 'gibrans')).toMatchObject({ serverId: 'lightsail', profile: 'profile-prsocial' })
    expect(servers.every(s => s.paused && !s.alias && s.interval === 60)).toBe(true)
    expect(() => store.removeServer('instabox')).toThrow()
    for (const a of accounts) store.removeAccount(a.id)
    store.removeServer('instabox')
    store.close()
    const reopened = open(path)
    expect(reopened.inventory().accounts).toHaveLength(0)
    expect(reopened.inventory().servers).toHaveLength(1)
    reopened.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('updates by stable id, enforces references and keeps note content out of history', () => {
  const store = open()
  const a = store.inventory().accounts[0]
  const edited = { ...a, alias: 'renamed', notes: "operator's canary" }
  store.saveAccount(edited)
  expect(store.inventory().accounts).toContainEqual(edited)
  expect(() => store.saveAccount({ ...edited, serverId: 'missing' })).toThrow()
  const history = store.db.prepare('SELECT * FROM inventory_changes').all()
  expect(history).toHaveLength(1)
  expect(JSON.stringify(history)).not.toContain('canary')
})

test('rejects recognizable secrets and aliases that would make a backup ambiguous', () => {
  const store = open()
  const [a,b] = store.inventory().accounts
  expect(() => store.saveAccount({ ...a, notes:'password: synthetic-canary' })).toThrow()
  store.saveAccount({ ...a, alias:'Équipe' })
  expect(() => store.saveAccount({ ...b, alias:'équipe' })).toThrow()
  expect(JSON.stringify(store.backup())).not.toContain('synthetic-canary')
  expect(() => store.restore(store.backup(),'preview')).not.toThrow()
})

test('preview is read-only; apply replaces everything and cannot activate connections', () => {
  const store = open()
  store.saveServer({ ...store.inventory().servers[0], paused: false, alias: 'private-host' })
  const before = store.inventory()
  const backup = store.backup()
  expect(JSON.stringify(backup)).not.toContain('private-host')
  backup.accounts = [{ ...backup.accounts[0], id: 'new-id' }]
  backup.preferences.cpu = 77
  expect(() => store.restore(backup, 'apply')).toThrow()
  const conflicts = store.restore(backup, 'preview')
  expect(conflicts).toContainEqual(expect.objectContaining({ field: 'alias' }))
  expect(conflicts).toContainEqual(expect.objectContaining({ field: 'id' }))
  expect(store.inventory()).toEqual(before)
  expect(() => store.restore({ ...backup, accounts: [] }, 'apply')).toThrow()
  store.restore(backup, 'preview')
  expect(store.restore(backup, 'apply')).toEqual(conflicts)
  const restored = store.inventory()
  expect(restored.accounts).toEqual(backup.accounts)
  expect(restored.preferences.cpu).toBe(77)
  expect(restored.servers.every(s => s.paused && !s.alias)).toBe(true)
  expect(() => store.restore(backup, 'apply')).toThrow()
})

test('two tabs can preview independently until one replaces the inventory', () => {
  const store = open()
  const first = { ...store.backup(), accounts: [] }
  const second = store.backup()
  store.restore(first, 'preview')
  store.restore(second, 'preview')
  store.restore(first, 'apply')
  expect(store.inventory().accounts).toEqual([])
  expect(() => store.restore(second, 'apply')).toThrow()
})

test('rejects stale previews and invalid edits without changing the inventory', () => {
  const store = open()
  const backup = store.backup()
  store.restore(backup, 'preview')
  store.savePreferences({ ...backup.preferences, disk: 80 })
  const before = store.inventory()
  expect(() => store.restore(backup, 'apply')).toThrow()
  for (const interval of [29, 901, 45.5]) {
    expect(() => store.saveServer({ ...before.servers[0], interval })).toThrow()
  }
  expect(() => store.savePreferences({ ...before.preferences, timezone: 'invalid' })).toThrow()
  expect(() => store.saveAccount({ ...before.accounts[0], createdDate: '2025-02-29' })).toThrow()
  expect(store.inventory()).toEqual(before)
})

test('rejects invalid backups and rolls back mid-import failures', () => {
  const store = open()
  const before = store.inventory()
  const b = store.backup()
  for (const invalid of [
    { ...b, version: 2 }, { ...b, servers: [] }, { ...b, servers: before.servers },
    { ...b, accounts: [...b.accounts, b.accounts[0]] },
    { ...b, preferences: { ...b.preferences, ram: 101 } },
  ]) expect(() => store.restore(invalid, 'preview')).toThrow()
  store.restore(b, 'preview')
  store.db.exec(`CREATE TRIGGER fail BEFORE INSERT ON accounts BEGIN SELECT RAISE(ABORT, 'test'); END`)
  expect(() => store.restore(b, 'apply')).toThrow('test')
  expect(store.inventory()).toEqual(before)
})
