import { moneyFields, type Query, type SavedRow } from '../../shared/finance.ts'
import { decimal, usd } from '../../shared/money.ts'
import type { AccountReport, Metric, Report } from '../../shared/report.ts'
import type { Account } from '../../shared/schema.ts'
import type { Ledger } from './ledger.ts'

const dayMs = 86400000
const scale = 1000000000000n // micro-USD × micro-IDR per USD
function rounded(n: bigint, denominator: bigint): bigint {
  return n < 0n ? -rounded(-n, denominator) : (n + denominator / 2n) / denominator
}

function bucket(date: string, unit: Query['unit']) {
  if (unit === 'day') return date
  if (unit === 'month') return date.slice(0, 7) + '-01'
  const d = new Date(date)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().split('T')[0]
}

type Entry = { row: SavedRow; amount: bigint | null; provisional?: boolean; unresolved?: boolean }
type Period = { expected: number; earnings: Entry[]; adjustments: Entry[]; expenses: Entry[] }
const period = (): Period => ({ expected: 0, earnings: [], adjustments: [], expenses: [] })

export function report(
  ledger: Ledger,
  q: Query,
  now: Date,
  accounts: Account[],
  timezone: string,
): Report {
  const local = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, dateStyle: 'short' })
  const today = local.format(now)
  const selected = accounts.filter((a) => !q.accountId || a.id === q.accountId)
  const ids = new Set(selected.map((a) => a.id))
  // Snapshot fields and today's card are independent of the profit window.
  const rows = ledger
    .read(q)
    .filter(
      (r) =>
        r.op === 'upsert' &&
        (r.kind === 'expense' && !r.accountId
          ? !q.accountId
          : !('accountId' in r) || (!!r.accountId && ids.has(r.accountId))),
    )
    .sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt))
  const rates = rows.filter((r) => r.kind === 'rate').sort((a, b) => a.date.localeCompare(b.date))
  const rateAt = (date: string) => rates.findLast((r) => r.date <= date)?.idrPerUsd
  const format = (n: bigint) => (q.currency === 'USD' ? decimal(n) : rounded(n, scale).toString())
  function convert(value: string, date: string) {
    if (q.currency === 'USD') return usd(value)
    const rate = rateAt(date)
    return rate ? usd(value) * usd(rate) : null
  }
  function metric(entries: Entry[], expected = 0, snapshot = false): Metric {
    let sum = 0n,
      count = 0,
      stale = false,
      partial = entries.length < expected
    let last: SavedRow | undefined
    for (const { row, amount, provisional, unresolved } of entries) {
      if (amount === null || provisional || unresolved) partial = true
      if (amount !== null) {
        sum += amount
        count++
      }
      if (!last || Date.parse(last.observedAt) < Date.parse(row.observedAt)) last = row
      const age = now.getTime() - Date.parse(row.observedAt)
      if (snapshot && (age < 0 || age > dayMs)) stale = true
    }
    return {
      value: count ? format(sum) : null,
      ...(snapshot ? { count } : {}),
      partial,
      stale,
      asOf: last?.observedAt ?? null,
      source: last && entries.every((e) => e.row.source === last?.source) ? last.source : null,
    }
  }
  function totals(p: Period) {
    const earnings = metric(p.earnings, p.expected)
    const adjustments = metric(p.adjustments)
    const expenses = metric(p.expenses)
    const profit = metric([
      ...p.earnings,
      ...p.adjustments,
      ...p.expenses.map((e) => ({ ...e, amount: e.amount === null ? null : -e.amount })),
    ])
    profit.partial ||= earnings.partial
    return { earnings, adjustments, expenses, profit }
  }

  const all = period()
  const periods = new Map<string, Period>()
  for (let t = Date.parse(q.from); t <= Date.parse(q.to); t += dayMs) {
    const key = bucket(new Date(t).toISOString().slice(0, 10), q.unit)
    const p = periods.get(key) ?? period()
    p.expected += selected.length
    all.expected += selected.length
    periods.set(key, p)
  }
  const days = new Map<string, Entry>()
  const todayEntries: Entry[] = [],
    balances: Entry[] = [],
    payouts: Entry[] = []
  const expenses: SavedRow[] = []
  function record(kind: 'earnings' | 'expenses' | 'adjustments', entry: Entry) {
    const date = entry.row.date
    if (date < q.from || date > q.to) return
    all[kind].push(entry)
    periods.get(bucket(date, q.unit))![kind].push(entry)
  }
  for (const row of rows) {
    if (row.kind === 'day' || (row.kind === 'stat' && row.field === 'today')) {
      const key = `${row.accountId}:${row.date}`
      const prev = days.get(key)?.row
      if (
        row.kind === 'stat' &&
        prev?.kind === 'day' &&
        Date.parse(prev.observedAt) === Date.parse(row.observedAt)
      )
        continue
      days.set(key, {
        row,
        amount: convert(row.kind === 'day' ? row.amount : row.value, row.date),
        provisional: row.kind === 'day' && row.provisional,
      })
    } else if (row.kind === 'adjustment' && !row.included) {
      record('adjustments', {
        row,
        amount: row.included === null ? null : convert(row.amount, row.date),
        unresolved: row.included === null,
      })
    } else if (row.kind === 'expense' && row.date >= q.from && row.date <= q.to) {
      expenses.push(row)
      const rate = row.lockedRate ?? rateAt(row.date)
      const amount =
        row.currency === 'USD'
          ? convert(row.amount, row.date)
          : q.currency === 'IDR'
            ? BigInt(row.amount) * scale
            : rate
              ? rounded(BigInt(row.amount) * scale, usd(rate))
              : null
      record('expenses', { row, amount })
    }
  }
  for (const entry of days.values()) {
    record('earnings', entry)
    if (entry.row.date === today) todayEntries.push(entry)
  }

  const details = selected.map(({ id, alias }): AccountReport => {
    const own = rows.filter((r) => 'accountId' in r && r.accountId === id)
    const latest = new Map<string, Extract<SavedRow, { kind: 'stat' }>>()
    const linked = new Map<string, Extract<SavedRow, { kind: 'linked' }>>()
    const stats: Record<string, Metric> = {},
      networks: Record<string, Metric> = Object.create(null)
    for (const r of own) {
      if (r.kind === 'stat') latest.set(r.field + ':' + (r.network ?? ''), r)
      if (r.kind === 'linked') linked.set(JSON.stringify([r.network, r.handle]), r)
    }
    for (const row of latest.values()) {
      const money = moneyFields.has(row.field)
      const entry = {
        row,
        amount: money ? convert(row.value, local.format(new Date(row.observedAt))) : 0n,
      }
      const m = metric([entry], 1, true)
      if (!money) m.value = row.value
      else m.originalUsd = row.value
      if (row.network) networks[row.network] = m
      else stats[row.field] = m
      if (row.field === 'balance') balances.push(entry)
      if (row.field === 'paidOut') payouts.push(entry)
    }
    return {
      id,
      alias,
      stats,
      networks,
      linked: [...linked.values()],
      methods: own.filter((r) => r.kind === 'method'),
      archived: own.findLast((r) => r.kind === 'archive')?.archived ?? false,
      earnings: metric(
        all.earnings.filter((e) => 'accountId' in e.row && e.row.accountId === id),
        all.expected / selected.length,
      ),
    }
  })
  const series = Array.from(periods, ([date, p]) => {
    const { earnings, expenses, adjustments, profit } = totals(p)
    return {
      date,
      earnings: earnings.value,
      expenses: expenses.value,
      adjustments: adjustments.value,
      profit: profit.value,
      partial: profit.partial,
    }
  })
  return {
    revision: ledger.revision(),
    accounts: details,
    series,
    expenses,
    cards: {
      ...totals(all),
      today: metric(todayEntries, selected.length, true),
      balance: metric(balances, selected.length, true),
      paidOut: metric(payouts, selected.length, true),
    },
    coverage: {
      expected: all.expected,
      observed: all.earnings.length,
      missingRate: [...all.earnings, ...all.adjustments, ...all.expenses].some(
        (e) => e.amount === null && !e.unresolved,
      ),
      provisional: all.earnings.some((e) => e.provisional),
      unresolved: all.adjustments.some((e) => e.unresolved),
    },
    notifications: ledger.notifications(q).map((x) => x.message),
  }
}
