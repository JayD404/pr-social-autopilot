import { expect, it } from 'vitest'
import type { Query, Row } from '../shared/finance.ts'
import { accountSchema } from '../shared/schema.ts'
import type { Ledger } from '../server/finance/ledger.ts'
import { report } from '../server/finance/report.ts'

const date = '2026-12-27'
const now = new Date('2026-12-26T18:00:00Z') // Sunday in Jakarta
const base = { date, observedAt: now.toISOString(), op: 'upsert' as const }
const a = { ...base, accountId: 'a' }
const day = { ...a, kind: 'day', amount: '1.20', provisional: false } as const
const adjustment = { ...a, kind: 'adjustment', ref: 'r', amount: '-0.10', included: false } as const
const expense = { ...base, kind: 'expense', currency: 'USD', amount: '0.25', category: 'AWS' } as const
const rate = { ...base, kind: 'rate', idrPerUsd: '15000' } as const
const accounts = ['a', 'b'].map(id => accountSchema.parse({ id, alias: id, serverId: 's' }))

function run(rows: (Row & { lockedRate?: string | null })[], query: Partial<Query> = {}, both = false) {
  const ledger = {
    revision: () => 3,
    notifications: (q: Query) => [{ message: 'Saldo diperbarui' }, { message: q.accountId ?? 'Semua akun' }],
    read: () => rows.map((r, i) => ({ ...r, source: 'csv', recordedAt: base.observedAt, id: String(i) })),
  } as unknown as Ledger
  return report(ledger, { from: date, to: date, currency: 'USD', unit: 'day', ...query }, now,
    both ? accounts : accounts.slice(0, 1), 'Asia/Jakarta')
}

it('net: credits each day once, excluding network details, included refunds and withdrawals', () => {
  const result = run([day, { ...day, amount: '0.90', observedAt: '2026-12-26T17:00:00Z' },
    { ...a, kind: 'stat', field: 'today', value: '1.20' },
    { ...a, kind: 'stat', field: 'networkEarned', network: 'X', value: '1.20' },
    adjustment, { ...adjustment, ref: 'other', included: true }, expense,
    { ...a, kind: 'withdrawal', method: 'Bank', masked: '***', status: 'Paid', amount: '0.50' }])
  expect(result.cards.profit).toMatchObject({ value: '0.85', partial: false })
  expect(result.cards.paidOut.value).toBeNull()
  expect(result.coverage.observed).toBe(1)
})

it('coverage: distinguishes zero, missing days, counting and unknown adjustments', () => {
  expect(run([]).cards.profit.value).toBeNull()
  const result = run([{ ...day, amount: '0' }], { to: '2026-12-29' }, true)
  expect(result.coverage).toMatchObject({ observed: 1, expected: 6 })
  expect(result.cards.profit).toMatchObject({ value: '0', partial: true })
  expect(result.series.map(p => p.earnings)).toEqual(['0', null, null])
  expect(run([{ ...day, provisional: true }]).cards.profit.partial).toBe(true)
  expect(run([day, { ...adjustment, included: null }]).cards.profit).toMatchObject({ value: '1.2', partial: true })
})

it('fx: rounds both signs away at half, ignores future rates and preserves locked expenses', () => {
  const q = { currency: 'IDR' as const }
  const tiny = { ...day, amount: '0.0001' }
  const result = run([tiny, { ...adjustment, amount: '-0.0001' }, rate], q)
  expect(result.cards.earnings.value).toBe('2')
  expect(result.cards.adjustments.value).toBe('-2')
  const missing = run([tiny, { ...rate, date: '2026-12-28' }], q)
  expect(missing.cards.earnings.value).toBeNull()
  expect(missing.coverage.missingRate).toBe(true)
  expect(run([day, rate, { ...expense, currency: 'IDR', amount: '5000', lockedRate: '10000' }]).cards.profit.value).toBe('0.7')
})

it('weekly: starts on Monday, not Sunday; today is independent of the filter', () => {
  const monday = '2026-12-28'
  const rows = [day, { ...day, date: monday, amount: '2' }]
  expect(run(rows, { to: monday, unit: 'week' }).series.map(p => p.date)).toEqual(['2026-12-21', monday])
  const { cards } = run(rows, { from: monday, to: monday })
  expect(cards.today.value).toBe('1.2')
  expect(cards.earnings.value).toBe('2')
})

it('counts shared expenses once and excludes them from account results', () => {
  const rows = [day, { ...day, accountId: 'b' }, expense, { ...expense, accountId: 'a' }]
  expect(run(rows, {}, true).cards.profit.value).toBe('1.9')
  expect(run(rows, { accountId: 'a' }, true).cards.profit.value).toBe('0.95')
})

it('uses the newest observation per field and flags stale balances', () => {
  const stat = { ...a, kind: 'stat', field: 'balance', value: '2', observedAt: '2026-12-25T17:00:00Z' } as const
  const result = run([stat, { ...stat, value: '1', observedAt: '2026-12-23T17:00:00Z' }])
  expect(result.cards.balance).toMatchObject({ value: '2', stale: true, source: 'csv' })
})

it('uses local observation dates for snapshots and site dates for income', () => {
  const result = run([rate, { ...rate, date: '2026-12-26', idrPerUsd: '10000' },
    { ...a, kind: 'stat', date: '2026-12-26', field: 'balance', value: '1' },
    { ...day, date: '2026-12-26', amount: '1' }], { from: '2026-12-26', currency: 'IDR' })
  expect(result.cards.balance.value).toBe('15000')
  expect(result.cards.earnings.value).toBe('10000')
  expect(result.cards.today.value).toBeNull()
})

it('returns only notification messages for the requested account', () => {
  expect(run([], { accountId: 'a' }).notifications).toEqual(['Saldo diperbarui', 'a'])
})

it('keeps only the latest linked snapshot per account, network and handle', () => {
  const link = { ...a, kind: 'linked', network: 'X', handle: 'alice', followers: 42, tasks: 2, status: 'Active' } as const
  const result = run([link, { ...link, observedAt: '2026-12-26T17:00:00Z', followers: 12 },
    { ...link, network: 'Y' }, { ...link, handle: 'bob' }, { ...link, accountId: 'b' }], {}, true)
  expect(result.accounts[0].linked).toMatchObject([link, { ...link, network: 'Y' }, { ...link, handle: 'bob' }])
  expect(result.accounts[1].linked).toMatchObject([{ ...link, accountId: 'b' }])
})

it('marks even a one-millisecond future observation stale but accepts exactly 24 hours', () => {
  const balance = { ...a, kind: 'stat', field: 'balance', value: '2' } as const
  const future = new Date(now.getTime() + 1).toISOString()
  const result = run([{ ...balance, observedAt: future }, { ...day, observedAt: future }])
  expect(result.accounts[0].stats.balance.stale).toBe(true)
  expect(result.cards.balance.stale).toBe(true)
  expect(result.cards.today.stale).toBe(true)
  expect(run([{ ...balance, observedAt: '2026-12-25T18:00:00Z' }]).cards.balance.stale).toBe(false)
})

it('keeps monthly gaps and original USD values without mixing currencies', () => {
  const result = run([day, rate, { ...day, date: '2026-10-31' }, { ...a, kind: 'stat', field: 'earned', value: '9' }],
    { from: '2026-10-31', unit: 'month', currency: 'IDR' })
  expect(result.series.map(p => p.earnings)).toEqual([null, null, '18000'])
  expect(result.accounts[0].stats.earned.originalUsd).toBe('9')
  expect(result.cards.earnings).toMatchObject({ value: '18000', partial: true })
  expect(result.coverage.missingRate).toBe(true)
})
