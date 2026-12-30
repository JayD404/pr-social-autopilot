import { createHash, randomUUID } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import {
  chunks,
  manifestSchema,
  maxBackup,
  writeArchive,
  type Manifest,
  type RestorePreview,
} from '../../shared/finance-backup.ts'
import { rowSchema, type Receipt } from '../../shared/finance.ts'
import { usd } from '../../shared/money.ts'
import { backupSchema, idSchema, serverSchema, type BackupV1 } from '../../shared/schema.ts'
import type { Monitor } from '../../shared/telemetry.ts'
import { openStore, type Store } from '../store.ts'
import { financeKinds, financeTables } from './schema.ts'
import { createLedger } from './ledger.ts'

type RecordRow = Record<string, string | null>
type Tables = Record<string, RecordRow[]>
type Mapping = Record<string, string>
type Stage = {
  manifest: Manifest
  parts: Buffer[]
  expires: number
  timer: NodeJS.Timeout
  size: number
  approval?: { ticket: string; revision: string; mapping: Mapping }
}
const ttl = 300_000
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Cadangan atau pratinjau tidak valid.')
}

function snapshot(store: Store): Tables {
  return Object.fromEntries(
    financeTables.map((table) => {
      const query = store.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`)
      query.setReadBigInts(true)
      return [
        table,
        query
          .all()
          .map((row) =>
            Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v === null ? null : String(v)])),
          ),
      ]
    }),
  )
}

function payload(stage: Stage) {
  check(stage.parts.length === stage.manifest.parts.length)
  const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(stage.parts)))
  if (data.version === 1) {
    check(stage.size <= 1024 * 1024 + JSON.stringify(stage.manifest).length)
    return { version: 1 as const, inventory: backupSchema.parse(data) }
  }
  const { inventory, finance } = z
    .strictObject({ version: z.literal(2), inventory: backupSchema, finance: z.unknown() })
    .parse(data)
  check(finance && typeof finance === 'object' && Object.keys(finance).length === financeTables.length)
  const tables = finance as Tables
  for (const name of financeTables) check(Array.isArray(tables[name]))
  return { version: 2 as const, inventory, tables }
}

const batch = z.strictObject({
  id: idSchema,
  recordedAt: z.iso.datetime(),
  source: z.enum(['manual', 'ocr', 'csv']),
  revision: z
    .string()
    .regex(/^[1-9]\d*$/)
    .refine((v) => Number.isSafeInteger(Number(v))),
})
const label = serverSchema.shape.label
const metadata = z.strictObject({
  source: batch.shape.source,
  recordedAt: batch.shape.recordedAt,
  serverLabel: label.optional(),
  lockedRate: z
    .string()
    .refine((v) => usd(v) > 0n)
    .nullish(),
})
function validateRow(table: string, row: RecordRow) {
  if (table === 'finance_batches') return batch.parse(row)
  idSchema.parse(row.batchId)
  if (table === 'finance_revisions' || table === 'finance_reminders') {
    idSchema.parse(row.rowId)
    if (table === 'finance_reminders') {
      if (row.kind === 'threshold') check(row.message === 'Saldo mencapai minimum.')
      else
        check(
          row.kind === 'status' &&
            /^Penarikan: (Pending|Paid|Rejected) → (Pending|Paid|Rejected)$/.test(row.message!),
        )
      return
    }
    z.enum(financeKinds).parse(row.kind)
    check(row.beforeRow || row.afterRow)
    for (const raw of [row.beforeRow, row.afterRow])
      if (raw !== null) {
        const { source, recordedAt, serverLabel, lockedRate, ...fields } = JSON.parse(raw)
        metadata.parse({ source, recordedAt, serverLabel, lockedRate })
        const item = rowSchema.parse(fields)
        check(
          item.kind === row.kind &&
            item.id === row.rowId &&
            ('accountId' in item ? (item.accountId ?? null) : null) === row.accountId,
        )
      }
    return
  }
  if (row.serverLabel != null) label.parse(row.serverLabel)
  for (const key of ['provisional', 'included', 'archived'])
    if (row[key] != null) check(row[key] === '0' || row[key] === '1')
}

function replace(store: Store, inventory: BackupV1, tables: Tables) {
  for (const table of [...financeTables].reverse()) store.db.exec(`DELETE FROM ${table}`)
  store.restore(inventory, 'preview')
  store.restore(inventory, 'apply')
  for (const table of financeTables) {
    // Only the local allowlist and local SQLite schema determine SQL identifiers.
    const columns = store.db.prepare(`PRAGMA table_info(${table})`).all()
    const insert = store.db.prepare(`INSERT INTO ${table} VALUES (${columns.map(() => '?').join(',')})`)
    for (const row of tables[table]) {
      check(row && Object.keys(row).length === columns.length)
      const values = columns.map((column) => {
        const key = String(column.name),
          value = row[key]
        if (value === null) return null
        check(typeof value === 'string')
        if (
          column.type === 'INTEGER' ||
          (column.type === 'ANY' && !['trusted', 'badge'].includes(row.field!))
        ) {
          check(/^-?\d{1,19}$/.test(value) && BigInt.asIntN(64, BigInt(value)).toString() === value)
          return BigInt(value)
        }
        return value
      })
      validateRow(table, row)
      insert.run(...values)
    }
  }
  // Decode through the ledger's own money and row schemas, including archived accounts.
  const rows = createLedger(store).read({
    from: '0001-01-01',
    to: '9999-12-31',
    unit: 'day',
    currency: 'USD',
  })
  check(new Set(rows.map((r) => r.id)).size === rows.length)
}

function remap(tables: Tables, inventory: BackupV1, mapping: Mapping) {
  const servers = new Set(inventory.servers.map((s) => s.id))
  for (const table of financeTables)
    for (const row of tables[table]) {
      if (row.serverId && !servers.has(row.serverId)) row.serverId = null
      if (!row.accountId || !Object.hasOwn(mapping, row.accountId)) continue
      row.accountId = mapping[row.accountId]
      for (const key of ['beforeRow', 'afterRow'])
        if (row[key]) {
          row[key] = JSON.stringify({ ...JSON.parse(row[key]), accountId: row.accountId })
        }
    }
}

export function createBackup(store: Store, monitor: Pick<Monitor, 'reset'>, notify: () => void) {
  const stages = new Map<string, Stage>()
  const revision = () =>
    `${store.revision()}:${store.db.prepare('SELECT max(revision) AS n FROM finance_batches').get()?.n ?? 0}`
  function cancel(id: string) {
    const stage = stages.get(id)
    if (stage) clearTimeout(stage.timer)
    stages.delete(id)
  }
  function access<T>(id: string, run: (stage: Stage) => T) {
    try {
      const stage = stages.get(id)
      check(stage && Date.now() < stage.expires)
      return run(stage)
    } catch (err) {
      cancel(id)
      throw err
    }
  }
  function exportBackup() {
    const bytes = store.transaction(() =>
      Buffer.from(JSON.stringify({ version: 2, inventory: store.backup(), finance: snapshot(store) })),
    )
    const parts = chunks(bytes)
    const manifest = manifestSchema.parse({
      version: 2,
      parts: parts.map((p, index) => ({ index, bytes: p.length, sha256: digest(p) })),
    })
    return writeArchive(manifest, parts)
  }
  function startRestore(input: Manifest) {
    const manifest = manifestSchema.parse(input)
    const size = manifest.parts.reduce((n, p) => n + p.bytes, JSON.stringify(manifest).length)
    check(stages.size < 8 && [...stages.values()].reduce((n, s) => n + s.size, size) <= maxBackup)
    const id = randomUUID()
    stages.set(id, {
      manifest,
      size,
      expires: Date.now() + ttl,
      parts: [],
      timer: setTimeout(() => cancel(id), ttl).unref(),
    })
    return id
  }
  function putPart(id: string, index: number, base64: string) {
    access(id, (stage) => {
      const expected = stage.manifest.parts[index]
      check(
        expected &&
          index === stage.parts.length &&
          typeof base64 === 'string' &&
          base64.length === Math.ceil(expected.bytes / 3) * 4,
      )
      const part = Buffer.from(base64, 'base64')
      check(
        part.length === expected.bytes &&
          part.toString('base64') === base64 &&
          digest(part) === expected.sha256,
      )
      stage.parts.push(part)
    })
  }
  function previewRestore(id: string, input: Mapping): RestorePreview {
    return access(id, (stage) => {
      stage.approval = undefined
      const mapping = z.record(idSchema, idSchema).parse(input)
      const { version, inventory, tables } = payload(stage)
      const current = store.inventory()
      const targets = inventory.accounts.map(({ id, alias, username }) => ({ id, alias, username }))
      const conflicts: string[] = []
      for (const a of targets)
        if (
          current.accounts.some((c) => a.id === c.id || a.alias.toLowerCase() === c.alias.toLowerCase())
        )
          conflicts.push(`Akun: ${a.alias} (${a.id})`)
      for (const s of inventory.servers)
        if (current.servers.some((c) => s.id === c.id)) conflicts.push(`Server: ${s.label}`)
      const owners: string[] = []
      const counts: Record<string, number> = { akun: targets.length, server: inventory.servers.length }
      if (tables) {
        const scratch = openStore(':memory:')
        try {
          scratch.transaction(() => replace(scratch, inventory, tables))
        } finally {
          scratch.close()
        }
        for (const kind of financeKinds) counts[kind] = tables[`finance_${kind}`].length
      } else {
        const history = new Set<string>()
        for (const table of financeTables) {
          if (table === 'finance_batches' || table === 'finance_preference' || table === 'finance_rate')
            continue
          for (const row of store.db
            .prepare(`SELECT DISTINCT accountId FROM ${table} WHERE accountId IS NOT NULL`)
            .iterate())
            history.add(String(row.accountId))
        }
        for (const a of current.accounts)
          if (
            history.has(a.id) &&
            !inventory.accounts.some(
              (c) =>
                c.id === a.id &&
                c.username === a.username &&
                c.email === a.email &&
                c.profile === a.profile &&
                c.createdDate === a.createdDate,
            )
          )
            owners.push(a.id)
        const assigned = new Set([...history].filter((a) => !owners.includes(a)))
        for (const target of Object.values(mapping)) {
          check(targets.some((t) => t.id === target) && !assigned.has(target))
          assigned.add(target)
        }
      }
      check(Object.keys(mapping).every((key) => owners.includes(key)))
      check(stage.expires > Date.now())
      const ticket = owners.every((key) => Object.hasOwn(mapping, key)) ? randomUUID() : null
      if (ticket) stage.approval = { ticket, revision: revision(), mapping }
      return { version, counts, conflicts, ticket, owners, targets }
    })
  }
  function applyRestore(id: string, ticket: string): Receipt {
    const result = access(id, (stage) =>
      store.transaction(() => {
        cancel(id)
        const approval = stage.approval
        check(approval && approval.ticket === ticket && approval.revision === revision())
        const data = payload(stage)
        const tables = data.tables ?? snapshot(store)
        if (data.version === 1) remap(tables, data.inventory, approval.mapping)
        replace(store, data.inventory, tables)
        return {
          added: data.inventory.accounts.length + data.inventory.servers.length,
          updated: 0,
          skipped: 0,
          revision: store.revision(),
        }
      }),
    )
    monitor.reset()
    notify()
    return result
  }
  return { startRestore, putPart, previewRestore, applyRestore, cancel, exportBackup }
}

export function backupRouter(store: Store, monitor: Monitor, notify: () => void): Router {
  const router = Router()
  const api = createBackup(store, monitor, notify)
  router.get('/backup', (_req, res) => {
    try {
      res.attachment('prsocial-v2.zip').send(Buffer.from(api.exportBackup()))
    } catch {
      res.status(422).json({ message: 'Cadangan gagal dibuat. Batas ukuran 32 MiB.' })
    }
  })
  router.post('/restore/:action', (req, res) => {
    const body = req.body ?? {}
    try {
      switch (req.params.action) {
        case 'start':
          return res.json({ stage: api.startRestore(body.manifest) })
        case 'part':
          api.putPart(body.stage, body.index, body.base64)
          break
        case 'preview':
          return res.json(api.previewRestore(body.stage, body.mapping ?? {}))
        case 'apply':
          return res.json(api.applyRestore(body.stage, body.ticket))
        case 'cancel':
          api.cancel(body.stage)
          break
        default:
          return res.sendStatus(404)
      }
      res.sendStatus(204)
    } catch {
      res
        .status(409)
        .json({
          message: 'Cadangan, pemetaan, atau pratinjau tidak valid. Periksa berkas dan pratinjau ulang.',
        })
    }
  })
  return router
}
