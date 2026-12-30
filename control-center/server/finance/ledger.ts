import { randomUUID } from 'node:crypto'
import type { DatabaseSync, SQLInputValue, SQLOutputValue } from 'node:sqlite'
import {
  moneyFields,
  querySchema,
  rowSchema,
  type Batch,
  type Change,
  type FinanceNotification,
  type Preview,
  type Query,
  type Receipt,
  type Row,
  type SavedRow,
  type Source,
} from '../../shared/finance.ts'
import { decimal, usd } from '../../shared/money.ts'
import type { Store } from '../store.ts'
import { owner, reconcile, tickets, validate } from './batches.ts'
import { financeKinds } from './schema.ts'

function scaled(kind: Row['kind'], key: string, field: string, currency: string) {
  if (key === 'amount') return kind !== 'expense' || currency !== 'IDR'
  if (key === 'value') return moneyFields.has(field) || field === 'approvalRate'
  return key === 'minimum' || key === 'idrPerUsd' || key === 'lockedRate'
}

function decode(kind: Row['kind'], data: Record<string, SQLOutputValue>): SavedRow {
  const { source, recordedAt, lockedRate, serverLabel, batchId: _, ...fields } = data
  const row: Record<string, unknown> = { kind, op: 'upsert' }
  for (const [key, value] of Object.entries(fields)) {
    if ((value === null && key !== 'included') || (key === 'network' && value === '')) continue
    if (typeof value !== 'bigint') row[key] = value
    else if (scaled(kind, key, String(fields.field), String(fields.currency))) row[key] = decimal(value)
    else if (key === 'value' || key === 'amount') row[key] = value.toString()
    else if (key === 'tasks' || key === 'followers') row[key] = Number(value)
    else row[key] = Boolean(value)
  }
  const result: SavedRow = {
    ...rowSchema.parse(row),
    id: String(fields.id),
    source: source as Source,
    recordedAt: String(recordedAt),
  }
  if (result.kind === 'expense') {
    if (serverLabel) result.serverLabel = String(serverLabel)
    if (result.currency === 'IDR')
      result.lockedRate = typeof lockedRate === 'bigint' ? decimal(lockedRate) : null
  }
  return result
}

function history(db: DatabaseSync, accountId?: string): SavedRow[] {
  const rows: SavedRow[] = []
  for (const kind of financeKinds) {
    const scoped = accountId && kind !== 'rate' && kind !== 'preference'
    const statement = db.prepare(`SELECT r.*, b.source, b.recordedAt FROM finance_${kind} r
      JOIN finance_batches b ON r.batchId=b.id ${scoped ? 'WHERE r.accountId=? OR r.accountId IS NULL' : ''}`)
    statement.setReadBigInts(true)
    for (const data of statement.iterate(...(scoped ? [accountId] : []))) rows.push(decode(kind, data))
  }
  return rows
}

function saveRow(
  db: DatabaseSync,
  row: Row,
  before: SavedRow | null,
  batchId: string,
  source: Source,
  recordedAt: string,
): SavedRow {
  const id = row.id ?? randomUUID()
  const values: Record<string, SQLInputValue> = { id, batchId }
  // Only keys from the strict discriminated schema can become column names.
  for (const [key, value] of Object.entries(rowSchema.parse(row))) {
    if (['id', 'kind', 'op', 'decision', 'confirmed'].includes(key) || value === undefined) continue
    if (
      scaled(
        row.kind,
        key,
        row.kind === 'stat' ? row.field : '',
        row.kind === 'expense' ? row.currency : '',
      )
    )
      values[key] = usd(String(value))
    else if (
      key === 'amount' ||
      (key === 'value' && row.kind === 'stat' && !['badge', 'trusted'].includes(row.field))
    )
      values[key] = BigInt(String(value))
    else values[key] = typeof value === 'boolean' ? Number(value) : value
  }
  const saved: SavedRow = { ...row, id, source, recordedAt }
  if (saved.kind === 'expense') {
    if (saved.serverId && (before?.kind !== 'expense' || before.serverId !== saved.serverId)) {
      saved.serverLabel = String(
        db.prepare('SELECT label FROM servers WHERE id=?').get(saved.serverId)!.label,
      )
    } else if (before?.kind === 'expense' && before.serverId === saved.serverId && before.serverLabel)
      saved.serverLabel = before.serverLabel
    values.serverLabel = saved.serverLabel ?? null
    if (saved.currency === 'IDR') {
      const rate = db.prepare(
        'SELECT idrPerUsd FROM finance_rate WHERE date<=? ORDER BY date DESC LIMIT 1',
      )
      rate.setReadBigInts(true)
      const locked =
        before?.kind === 'expense' && before.date === saved.date && before.lockedRate
          ? usd(before.lockedRate)
          : rate.get(saved.date)?.idrPerUsd
      values.lockedRate = locked ?? null
      saved.lockedRate = typeof locked === 'bigint' ? decimal(locked) : null
    }
  }
  const keys = Object.keys(values)
  db.prepare(
    `INSERT INTO finance_${row.kind} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`,
  ).run(...Object.values(values))
  return saved
}

const clockSkew = 5 * 60 * 1000

function thresholds(rows: SavedRow[], now: number) {
  const balances = new Map<string, { observedAt: string; value: string }>()
  for (const row of rows) {
    if (row.kind !== 'stat' || row.field !== 'balance') continue
    if (row.observedAt > (balances.get(row.accountId)?.observedAt ?? ''))
      balances.set(row.accountId, row)
  }
  const reached = new Map<string, string>()
  for (const row of rows) {
    if (row.kind !== 'method' || Date.parse(row.observedAt) > now + clockSkew) continue
    const balance = balances.get(row.accountId)
    if (
      balance &&
      Date.parse(balance.observedAt) <= now + clockSkew &&
      now - Date.parse(balance.observedAt) <= 86400000 &&
      usd(balance.value) >= usd(row.minimum)
    )
      reached.set(row.id, row.accountId)
  }
  return reached
}

function commit(
  db: DatabaseSync,
  rows: SavedRow[],
  changes: Change[],
  source: Source,
  revision: number,
): Receipt {
  const receipt = { added: 0, updated: 0, skipped: 0, revision }
  const effective = changes.filter((c) => c.action !== 'skip')
  receipt.skipped = changes.length - effective.length
  if (!effective.length) return receipt
  const batchId = randomUUID(),
    recordedAt = new Date().toISOString()
  const now = Date.parse(recordedAt)
  db.prepare('INSERT INTO finance_batches(revision,id,recordedAt,source) VALUES (?,?,?,?)').run(
    ++receipt.revision,
    batchId,
    recordedAt,
    source,
  )
  const audit = db.prepare(
    'INSERT INTO finance_revisions(batchId,kind,rowId,accountId,beforeRow,afterRow) VALUES (?,?,?,?,?,?)',
  )
  const notify = db.prepare(
    'INSERT INTO finance_reminders(batchId,accountId,kind,rowId,message) VALUES (?,?,?,?,?)',
  )
  const current = new Map(rows.map((r) => [r.id, r]))
  // Effective rates in this same batch apply regardless of input order.
  const rateFirst = (c: Change) => Number((c.after ?? c.before)?.kind === 'rate')
  for (const change of effective.sort((a, b) => rateFirst(b) - rateFirst(a))) {
    const before = change.before as SavedRow | null
    if (before) {
      db.prepare(`DELETE FROM finance_${before.kind} WHERE id=?`).run(before.id)
      current.delete(before.id)
      receipt.updated++
    } else receipt.added++
    const after = change.after && saveRow(db, change.after, before, batchId, source, recordedAt)
    if (after) current.set(after.id, after)
    const row = after ?? before!
    audit.run(
      batchId,
      row.kind,
      row.id,
      owner(row) ?? null,
      before && JSON.stringify(before),
      after && JSON.stringify(after),
    )
    if (
      before?.kind === 'withdrawal' &&
      after?.kind === 'withdrawal' &&
      after.status !== before.status &&
      Date.parse(after.observedAt) <= now + clockSkew
    )
      notify.run(
        batchId,
        after.accountId,
        'status',
        after.id,
        `Penarikan: ${before.status} → ${after.status}`,
      )
  }
  if (effective.some((c) => c.after?.kind === 'rate')) {
    // Backfill only uncovered costs. Preserve original expense provenance; audit the lock under the rate batch.
    const lock = db.prepare(`UPDATE finance_expense SET lockedRate=(
      SELECT idrPerUsd FROM finance_rate WHERE date<=finance_expense.date ORDER BY date DESC LIMIT 1
    ) WHERE currency='IDR' AND lockedRate IS NULL AND date >= (SELECT min(date) FROM finance_rate)
    RETURNING id,lockedRate`)
    lock.setReadBigInts(true)
    for (const { id, lockedRate } of lock.all()) {
      const expense = current.get(String(id))!
      const updated = { ...expense, lockedRate: decimal(lockedRate as bigint) }
      audit.run(
        batchId,
        'expense',
        expense.id,
        owner(expense) ?? null,
        JSON.stringify(expense),
        JSON.stringify(updated),
      )
    }
  }
  const previous = thresholds(rows, now)
  for (const [id, accountId] of thresholds([...current.values()], now)) {
    if (!previous.has(id)) notify.run(batchId, accountId, 'threshold', id, 'Saldo mencapai minimum.')
  }
  return receipt
}

export function createLedger(store: Store) {
  const db = store.db,
    cache = tickets()
  const revision = () =>
    Number(db.prepare('SELECT max(revision) AS revision FROM finance_batches').get()?.revision ?? 0)
  return {
    revision,
    // Reports need pre-period rates, snapshots, payments and today's total outside the selected range.
    read(q: Query): SavedRow[] {
      return history(db, querySchema.parse(q).accountId)
    },
    notifications(q?: Query): FinanceNotification[] {
      const accountId = q && querySchema.parse(q).accountId
      return db
        .prepare(
          `SELECT accountId,kind,rowId,message,recordedAt FROM finance_reminders r
        JOIN finance_batches b ON b.id=r.batchId WHERE (? IS NULL OR accountId=?) ORDER BY revision DESC`,
        )
        .all(accountId ?? null, accountId ?? null) as FinanceNotification[]
    },
    preview(input: Batch): Preview {
      return store.transaction(() => {
        const { batch, issues } = validate(input)
        if (!batch) return { ticket: null, changes: [], issues }
        const result = reconcile(batch, history(db), store.inventory())
        const ticket = result.issues.length ? null : cache.issue(batch, store.revision(), revision())
        return { ...result, ticket }
      })
    },
    apply(input: Batch, ticket: string): Receipt {
      return store.transaction(() => {
        const { batch } = validate(input)
        const version = revision()
        cache.consume(ticket, batch, store.revision(), version)
        if (!batch) throw new Error('Data tidak valid.')
        const rows = history(db)
        const { changes, issues } = reconcile(batch, rows, store.inventory())
        if (issues.length) throw new Error('Periksa ulang perubahan.')
        return commit(db, rows, changes, batch.source, version)
      })
    },
  }
}

export type Ledger = ReturnType<typeof createLedger>
