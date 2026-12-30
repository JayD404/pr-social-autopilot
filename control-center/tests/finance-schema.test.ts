import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { openStore } from '../server/store.ts'
import { migrateFinance, financeTables } from '../server/finance/schema.ts'
import { decimal, usd } from '../shared/money.ts'
import { rowSchema } from '../shared/finance.ts'

test('money_exact', () => {
  expect(usd('0.0019')).toBe(1900n)
  expect(decimal(usd('-0.086200'))).toBe('-0.0862')
  expect(decimal(usd('9223372036854.775807'))).toBe('9223372036854.775807')
  expect(usd('-9223372036854.775808')).toBe(-9223372036854775808n)
  for (const v of ['9223372036854.775808', '-9223372036854.775809', '0.0000001', '1e3', '1,2', ''])
    expect(() => usd(v)).toThrow()
})

test('strict finance input', () => {
  const base = { date: '2026-02-28', observedAt: '2026-02-28T01:00:00Z', op: 'upsert', accountId: 'a' }
  const wd = { ...base, kind: 'withdrawal', masked: '***1234', method: 'test', amount: '1', status: 'Paid' }
  expect(rowSchema.safeParse(wd).success).toBe(true)
  for (const values of [{ date: '2026-02-29' }, { masked: 'raw' }, { amount: '-1' }, { op: 'clear' }, { raw: 'x' }])
    expect(rowSchema.safeParse({ ...wd, ...values }).success).toBe(false)
  expect(rowSchema.safeParse({ ...base, kind: 'stat', field: 'approvalRate', value: '100.000001' }).success).toBe(false)
  expect(rowSchema.safeParse({ ...base, kind: 'expense', category: 'test', amount: '1.5', currency: 'IDR' }).success).toBe(false)
})

test('reopen_v1', () => {
  const dir = mkdtempSync(join(tmpdir(), 'finance-'))
  const path = join(dir, 'fixture.sqlite')
  let store = openStore(path)
  try {
    store.savePreferences({ ...store.inventory().preferences, cpu: 80 })
    const inv = store.inventory()
    const history = store.db.prepare('SELECT * FROM inventory_changes').all()
    for (const table of [...financeTables].reverse()) store.db.exec(`DROP TABLE ${table}`)
    store.db.exec('DROP TABLE finance_schema')
    for (let i = 0; i < 2; i++) {
      store.close()
      store = openStore(path)
      expect(store.inventory()).toEqual(inv)
      expect(store.revision()).toBe(1)
      expect(store.db.prepare('SELECT * FROM inventory_changes').all()).toEqual(history)
      for (const table of financeTables) expect(store.db.prepare(`SELECT * FROM ${table}`).all()).toEqual([])
    }
  } finally {
    store.close()
    rmSync(dir, { recursive: true })
  }
})

test('rollback_migration', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec('CREATE TABLE finance_day(id TEXT)')
    expect(() => migrateFinance(db)).toThrow(/finance_day/)
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()).toEqual([{ name: 'finance_day' }])
  } finally { db.close() }
})
