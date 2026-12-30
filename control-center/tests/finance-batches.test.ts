import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { openStore, type Store } from '../server/store.ts'
import { createLedger, type Ledger } from '../server/finance/ledger.ts'
import { batchSchema, type Batch, type Query, type Row } from '../shared/finance.ts'

let store: Store, ledger: Ledger
const date = '2026-12-30'
const q: Query = { from: date, to: date, currency: 'USD', unit: 'day' }
const base = { accountId: 'a', date, observedAt: date + 'T01:00:00Z', op: 'upsert' } as const
const day = { ...base, kind: 'day', amount: '0.90', provisional: true } as const
const wd = { ...base, kind: 'withdrawal', amount: '1', method: 'Bank', masked: '***123', status: 'Pending' } as const
const balance = { ...base, kind: 'stat', field: 'balance', value: '0.90' } as const
const later = date + 'T02:00:00Z'
const batch = (...rows: Row[]): Batch => ({ rows, source: 'manual' })
function save(...rows: Row[]) {
  const data = batch(...rows)
  const preview = ledger.preview(data)
  expect(preview.issues).toEqual([])
  return ledger.apply(data, preview.ticket!)
}
beforeEach(() => {
  vi.useFakeTimers({ now: new Date(later) })
  store = openStore(':memory:')
  for (const id of ['a', 'b']) store.saveAccount({ ...store.inventory().accounts[0], id, alias: id })
  ledger = createLedger(store)
})
afterEach(() => { store.close(); vi.useRealTimers() })

test('same_day', () => {
  save(day)
  save({ ...day, amount: '1.20', observedAt: later }, { ...balance, value: '2', observedAt: later })
  expect(save(day, balance)).toMatchObject({ skipped: 1, added: 1 })
  const rows = ledger.read(q)
  expect(rows.filter(r => r.kind === 'day')).toMatchObject([{ amount: '1.2', source: 'manual' }])
  expect(rows.filter(r => r.kind === 'stat')).toHaveLength(2)
  expect(save({ ...day, amount: '1.200', observedAt: later })).toMatchObject({ skipped: 1, revision: 3 })
})

test('two_payouts', () => {
  save(wd)
  expect(ledger.preview(batch({ ...wd, amount: '1.00' })).ticket).toBeNull()
  const id = ledger.read(q)[0].id
  save({ ...wd, decision: 'distinct' })
  save({ ...wd, id, status: 'Paid' })
  expect(ledger.read(q)).toHaveLength(2)
  expect(ledger.notifications(q)).toMatchObject([{ kind: 'status', rowId: id, message: expect.stringContaining('Pending → Paid') }])
  expect(ledger.preview(batch({ ...wd, id, accountId: 'b' })).ticket).toBeNull()
})

test('atomic', () => {
  for (const invalid of [{ ...day, accountId: 'unknown' }, { ...day, amount: '2' }, { ...day, amount: '-1' }, { ...wd, ref: 'token=private' }])
    expect(ledger.preview(batch(day, invalid)).ticket).toBeNull()
  const data = batch(day, wd)
  const ticket = ledger.preview(data).ticket!
  store.db.exec("CREATE TRIGGER fail BEFORE INSERT ON finance_withdrawal BEGIN SELECT RAISE(ABORT,'rollback'); END")
  expect(() => ledger.apply(data, ticket)).toThrow()
  expect(ledger.read(q)).toEqual([])
  expect(ledger.revision()).toBe(0)
})

test('ticket_binding', () => {
  const data = batch(day)
  const issue = () => ledger.preview(data).ticket!
  let ticket = issue()
  expect(() => ledger.apply(batch(wd), ticket)).toThrow()
  expect(() => ledger.apply(data, ticket)).toThrow()
  ticket = issue()
  vi.advanceTimersByTime(300001)
  expect(() => ledger.apply(data, ticket)).toThrow()
  ticket = issue()
  store.savePreferences(store.inventory().preferences)
  expect(() => ledger.apply(data, ticket)).toThrow()
  ticket = issue()
  save(wd)
  expect(() => ledger.apply(data, ticket)).toThrow()
  ticket = issue()
  ledger.apply(data, ticket)
  expect(() => ledger.apply(data, ticket)).toThrow()
})

test('rates, native integer costs and server labels survive later edits and deletion', () => {
  const common = { date, observedAt: base.observedAt, op: 'upsert' } as const
  const cost = { ...common, kind: 'expense', category: 'Test', serverId: 'temp', amount: '9223372036854775807', currency: 'IDR' } as const
  const rate = { ...common, kind: 'rate', idrPerUsd: '15000.25' } as const
  store.saveServer({ ...store.inventory().servers[0], id: 'temp', label: 'Before' })
  save(cost, rate, { ...common, kind: 'preference', currency: 'IDR' })
  expect(ledger.preview(batch(cost)).ticket).toBeNull()
  save({ ...rate, idrPerUsd: '16000', observedAt: later })
  store.removeServer('temp')
  const saved = ledger.read(q).find(row => row.kind === 'expense')!
  expect(saved).toMatchObject({ amount: cost.amount, lockedRate: '15000.25', serverLabel: 'Before' })
  expect(saved.serverId).toBeUndefined()
  expect(save({ ...cost, serverId: undefined, id: saved.id, category: 'Other' }).updated).toBe(1)
  expect(ledger.read(q).find(r => r.kind === 'expense')?.lockedRate).toBe('15000.25')
})

test('threshold, status and replay reminders are persistent and scoped', () => {
  const method = { ...base, kind: 'method', minimum: '1', method: wd.method, masked: wd.masked } as const
  const payment = { ...wd, ref: 'T1' }
  save(method, balance, payment)
  expect(ledger.notifications()).toEqual([])
  const high = { ...balance, value: '1', observedAt: later }
  const paid = { ...payment, status: 'Paid', observedAt: later } as const
  save(high, paid)
  expect(save(high, paid).skipped).toBe(2)
  expect(createLedger(store).notifications()).toHaveLength(2)
  expect(ledger.notifications({ ...q, accountId: 'b' })).toEqual([])
  expect(ledger.read(q).filter(r => r.kind === 'withdrawal')).toHaveLength(1)
})

test('round trips integer, fractional and textual stats and nullable corrections', () => {
  const rows: Row[] = [
    { ...balance, field: 'approvalRate', value: '99.3' }, { ...balance, field: 'badge', value: '001' },
    { ...balance, field: 'total', value: '9223372036854775807' },
    { ...base, kind: 'adjustment', amount: '-0.0862', ref: 'adjust', included: null },
    { ...base, kind: 'linked', network: 'x', handle: '@a', followers: 0, tasks: 2, status: 'active' },
    { ...base, kind: 'archive', archived: true },
  ]
  save(...rows)
  expect(save(...rows).skipped).toBe(rows.length)
  expect(ledger.read({ ...q, accountId: 'b' })).toEqual([])
  expect(ledger.read(q)).toHaveLength(rows.length)
})

test('clear requires confirmation and leaves audit ownership intact', () => {
  save(day)
  const id = ledger.read(q)[0].id
  const clear = { ...day, id, op: 'clear' } as const
  expect(ledger.preview(batch(clear)).ticket).toBeNull()
  save({ ...clear, confirmed: true })
  expect(ledger.read(q)).toEqual([])
  expect(() => store.removeAccount('a')).toThrow()
  expect(() => store.restore(store.backup(), 'preview')).toThrow()
})

test('same-time corrections require an explicit ID and a single consistent decision', () => {
  save(day)
  const id = ledger.read(q)[0].id
  const corrected = { ...day, amount: '1.10' }
  expect(ledger.preview(batch(corrected)).ticket).toBeNull()
  expect(ledger.preview(batch(day, { ...corrected, id })).ticket).toBeNull()
  expect(save({ ...corrected, id })).toMatchObject({ updated: 1, revision: 2 })
  expect(ledger.read(q)).toMatchObject([{ amount: '1.1', id }])
})

test('canonical ticket includes source and normalizes money and UTC before comparison', () => {
  const ticket = ledger.preview(batch(day)).ticket!
  expect(() => ledger.apply({ ...batch(day), source: 'csv' }, ticket)).toThrow()
  const next = ledger.preview(batch(day)).ticket!
  const canonical = batch({ ...day, amount: '0.9000', observedAt: date + 'T01:00:00.000Z' })
  expect(ledger.apply(canonical, next)).toMatchObject({ added: 1 })
})

test('today and day cannot disagree at one observation, even across batches', () => {
  const today = { ...balance, field: 'today', value: '1' } as const
  expect(ledger.preview(batch(today, day)).ticket).toBeNull()
  expect(ledger.preview(batch(day, today)).ticket).toBeNull()
  save(today)
  expect(ledger.preview(batch(day)).ticket).toBeNull()
  save({ ...day, accountId: 'b' }, { ...day, amount: '1.000' })
  expect(ledger.preview(batch({ ...today, accountId: 'b' })).ticket).toBeNull()
  save({ ...day, observedAt: later })
})

test('OCR accepts structured fields only, not free text or settings', () => {
  const ocr = (...rows: Row[]) => batchSchema.safeParse({ source: 'ocr', rows }).success
  expect(ocr(day, balance, { ...wd, method: 'USDT' }, { ...balance, field: 'badge', value: 'Gold' })).toBe(true)
  for (const row of [
    { ...balance, field: 'trusted', value: 'OTP 123456' }, { ...balance, field: 'badge', value: 'private data' },
    { ...wd, method: 'secret phrase' }, { ...wd, method: 'USDT', ref: 'security code 123456' },
    { ...base, kind: 'linked', handle: 'user', network: 'Telegram', followers: 0, tasks: 0, status: 'passcode 123456' },
    { ...base, kind: 'archive', archived: true }, { ...base, kind: 'expense', currency: 'USD', amount: '1', category: 'raw' },
  ] as const) expect(ocr(row)).toBe(false)
})

test('future balance, method and status cannot trigger reminders; small clock skew is tolerated', () => {
  const method = { ...base, kind: 'method', minimum: '0.5', method: wd.method, masked: wd.masked } as const
  const future = '2026-12-31T00:00:00Z'
  save({ ...balance, observedAt: future }, method, { ...wd, ref: 'wd1' })
  save({ ...wd, ref: 'wd1', status: 'Paid', observedAt: future }, { ...method, accountId: 'b', observedAt: future }, { ...balance, accountId: 'b' })
  expect(ledger.notifications()).toEqual([])
  save({ ...balance, id: ledger.read({ ...q, accountId: 'a' }).find(r => r.kind === 'stat')!.id, observedAt: date + 'T02:01:00Z' })
  expect(ledger.notifications()).toMatchObject([{ kind: 'threshold', accountId: 'a' }])
})

test('a late first applicable rate locks previously uncovered IDR expenses once', () => {
  const cost = { ...base, kind: 'expense', currency: 'IDR', amount: '10000', category: 'AWS' } as const
  const rate = { kind: 'rate', date, observedAt: later, op: 'upsert', idrPerUsd: '16000' } as const
  const expense = () => ledger.read(q).find(r => r.kind === 'expense')!
  save(cost)
  save({ ...rate, date: '2026-12-31' })
  expect(expense().lockedRate).toBeNull()
  save({ ...rate, date: '2026-12-28', idrPerUsd: '14000' }, { ...rate, date: '2026-12-29', idrPerUsd: '15000.5' })
  expect(expense().lockedRate).toBe('15000.5')
  save(rate)
  expect(expense().lockedRate).toBe('15000.5')
  expect(store.db.prepare("SELECT count(*) AS count FROM finance_revisions WHERE kind='expense'").get()?.count).toBe(2)
})
