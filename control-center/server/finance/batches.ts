import { createHash, randomUUID } from 'node:crypto'
import {
  batchSchema,
  moneyFields,
  type Batch,
  type Change,
  type Issue,
  type Row,
  type SavedRow,
} from '../../shared/finance.ts'
import { decimal, usd } from '../../shared/money.ts'
import type { Inventory } from '../../shared/schema.ts'

function normalize(row: Row): Row {
  row.observedAt = new Date(row.observedAt).toISOString()
  const money = (v: string) => decimal(usd(v))
  if ('amount' in row)
    row.amount =
      row.kind === 'expense' && row.currency === 'IDR'
        ? BigInt(row.amount).toString()
        : money(row.amount)
  if (row.kind === 'method') row.minimum = money(row.minimum)
  if (row.kind === 'rate') row.idrPerUsd = money(row.idrPerUsd)
  if (row.kind === 'stat') {
    if (moneyFields.has(row.field) || row.field === 'approvalRate') row.value = money(row.value)
    else if (row.field !== 'trusted' && row.field !== 'badge') row.value = BigInt(row.value).toString()
  }
  return row
}

export function validate(input: Batch): { batch?: Batch; issues: Issue[] } {
  const parsed = batchSchema.safeParse(input)
  if (!parsed.success)
    return {
      issues: parsed.error.issues.map(({ path }) => ({
        index: Number(path[1] ?? 0),
        field: String(path[2] ?? path[0] ?? 'batch'),
        message: 'Data tidak valid.',
      })),
    }
  const batch = parsed.data
  batch.rows.forEach(normalize)
  if (Buffer.byteLength(JSON.stringify(batch)) > 1048576)
    return { issues: [{ index: 0, field: 'batch', message: 'Maksimum 1 MiB.' }] }
  return { batch, issues: [] }
}

export function tickets() {
  const cache = new Map<string, { expires: number; hash: string }>()
  const hash = (batch: Batch, inventory: number, revision: number) =>
    createHash('sha256')
      .update(JSON.stringify([batch, inventory, revision]))
      .digest('hex')
  function prune() {
    for (const [key, entry] of cache) if (entry.expires <= Date.now()) cache.delete(key)
  }
  return {
    issue(batch: Batch, inventory: number, revision: number) {
      prune()
      if (cache.size >= 128) cache.delete(cache.keys().next().value!)
      const key = randomUUID()
      cache.set(key, { expires: Date.now() + 300000, hash: hash(batch, inventory, revision) })
      return key
    },
    consume(key: string, batch: Batch | undefined, inventory: number, revision: number) {
      prune()
      const entry = cache.get(key)
      cache.delete(key)
      if (!entry || !batch || entry.hash !== hash(batch, inventory, revision))
        throw new Error('Pratinjau ulang data keuangan.')
    },
  }
}

export function owner(row: Row) {
  return 'accountId' in row ? row.accountId : undefined
}

function identity(row: Row) {
  const key = (...parts: string[]) => JSON.stringify([row.kind, owner(row), ...parts])
  switch (row.kind) {
    case 'stat':
      return key(row.field, row.network ?? '', row.observedAt)
    case 'linked':
      return key(row.network, row.handle, row.observedAt)
    case 'day':
    case 'rate':
      return key(row.date)
    case 'adjustment':
      return key(row.ref)
    case 'withdrawal':
      return row.ref ? key(row.ref) : undefined
    case 'expense':
      return undefined
    case 'method':
      return key(row.method)
    case 'preference':
    case 'archive':
      return key()
  }
}

function candidate(row: Row) {
  if (row.kind === 'withdrawal')
    return JSON.stringify([row.kind, row.accountId, row.date, row.amount, row.method.toLowerCase()])
  if (row.kind === 'expense')
    return JSON.stringify([
      row.kind,
      row.accountId,
      row.date,
      row.amount,
      row.currency,
      row.category.toLowerCase(),
    ])
}

function clean(row: Row): Row {
  const result = { ...row }
  delete result.confirmed
  if ('decision' in result) delete result.decision
  return result
}

function equal(a: Row, b: Row) {
  const fields = (r: Row) =>
    Object.entries(r)
      .filter(
        ([k, v]) =>
          v !== undefined && !['id', 'source', 'recordedAt', 'serverLabel', 'lockedRate'].includes(k),
      )
      .sort(([x], [y]) => x.localeCompare(y))
  return JSON.stringify(fields(a)) === JSON.stringify(fields(b))
}

export function reconcile(batch: Batch, rows: SavedRow[], inventory: Inventory) {
  const changes: Change[] = [],
    issues: Issue[] = []
  const byId = new Map(rows.map((row) => [row.id, row]))
  const byKey = new Map(rows.map((row) => [identity(row), row]))
  const candidates = new Map<string, Row[]>()
  function remember(row: Row) {
    const key = candidate(row)
    if (!key) return
    if (!candidates.has(key)) candidates.set(key, [])
    candidates.get(key)!.push(row)
  }
  rows.forEach(remember)
  const pending = new Map<string, Row>()
  const accounts = new Set(inventory.accounts.map((a) => a.id))
  const servers = new Set(inventory.servers.map((s) => s.id))
  batch.rows.forEach((input, index) => {
    const problem = (field: string, message: string) => {
      issues.push({ index, field, message })
    }
    const row = clean(input)
    const account = owner(row)
    if (account && !accounts.has(account)) return problem('accountId', 'ID akun tidak dikenal.')
    if (row.kind === 'expense' && row.serverId && !servers.has(row.serverId))
      return problem('serverId', 'ID server tidak dikenal.')
    const key = identity(row)
    const existing = key ? byKey.get(key) : undefined
    const before = (row.id ? byId.get(row.id) : existing) ?? null
    if (
      row.id &&
      (!before ||
        before.kind !== row.kind ||
        owner(before) !== account ||
        (existing && before !== existing))
    )
      return problem('id', 'ID tidak cocok dengan data atau akun.')
    if (
      before?.kind === 'withdrawal' &&
      row.kind === 'withdrawal' &&
      before.ref &&
      before.ref !== row.ref
    )
      return problem('ref', 'Referensi penarikan tidak cocok.')
    const possible = candidate(row)
    if ('decision' in input && input.decision === 'distinct' && (input.id || before))
      return problem('decision', 'Keputusan transaksi baru bertentangan dengan ID atau referensi lama.')
    if (possible && !before && (!('decision' in input) || !input.decision)) {
      const match = candidates
        .get(possible)
        ?.find((r) => row.kind !== 'withdrawal' || !row.ref || (r.kind === 'withdrawal' && !r.ref))
      if (match) {
        changes.push({ index, before: match, after: row, action: 'skip' })
        return problem('decision', 'Kemungkinan duplikat. Pilih ID lama atau konfirmasi transaksi baru.')
      }
    }
    if (before) row.id = before.id
    const keys = [key, row.id && `id:${row.id}`].filter((k): k is string => !!k)
    const prior = keys.map((k) => pending.get(k)).find(Boolean)
    if (prior) {
      if (!equal(prior, row)) return problem('id', 'Perubahan bertentangan dalam satu batch.')
      changes.push({ index, before, after: prior, action: 'skip' })
      return
    }
    if (
      before &&
      !input.id &&
      row.op === 'upsert' &&
      row.observedAt === before.observedAt &&
      !equal(before, row)
    )
      return problem('observedAt', 'Waktu sama dengan nilai berbeda. Pilih ID untuk mengoreksi.')
    const skip = before && (equal(before, row) || (!input.id && row.observedAt < before.observedAt))
    const action = skip ? 'skip' : row.op === 'clear' ? 'clear' : before ? 'update' : 'add'
    changes.push({ index, before, after: skip ? before : action === 'clear' ? null : row, action })
    if (!skip || before?.observedAt === row.observedAt) keys.forEach((k) => pending.set(k, row))
    if (!skip) remember(row)
  })
  // Check the projected observations, allowing an explicit correction of both records together.
  const replaced = new Set(changes.filter((c) => c.action !== 'skip').map((c) => c.before?.id))
  const daily = new Map<string, { date: string; amount: string }>()
  function checkDay(row: Row, index?: number) {
    if (!(row.kind === 'day' || (row.kind === 'stat' && row.field === 'today'))) return
    const key = `${row.accountId}:${row.observedAt}`
    const amount = row.kind === 'day' ? row.amount : row.value
    const other = daily.get(key)
    if (index !== undefined && other && (other.amount !== amount || other.date !== row.date)) {
      issues.push({
        index,
        field: row.kind === 'day' ? 'amount' : 'value',
        message: 'Penghasilan hari ini bertentangan pada waktu observasi yang sama.',
      })
    }
    daily.set(key, { date: row.date, amount })
  }
  for (const row of rows) if (!replaced.has(row.id)) checkDay(row)
  for (const change of changes)
    if (change.action !== 'clear') checkDay(batch.rows[change.index], change.index)
  return { changes, issues }
}
