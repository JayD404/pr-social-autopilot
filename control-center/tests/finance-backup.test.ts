import { afterEach, expect, test, vi } from 'vitest'
import { unzipSync, zipSync } from 'fflate'
import { openStore } from '../server/store.ts'
import { createBackup } from '../server/finance/backup.ts'
import { createLedger } from '../server/finance/ledger.ts'
import type { Batch } from '../shared/finance.ts'
import { readArchive, splitBackup, type Manifest } from '../shared/finance-backup.ts'

function fixture() {
  const store = openStore(':memory:')
  const reset = vi.fn(), notify = vi.fn()
  const service = createBackup(store, { reset }, notify)
  store.db.exec(`INSERT INTO finance_batches VALUES(1,'batch','2026-11-01T00:00:00Z','ocr');
    INSERT INTO finance_rate VALUES('rate','2026-11-01','2026-11-01T00:00:00Z','batch',16500123456);
    INSERT INTO finance_day VALUES('day','2026-11-01','2026-11-01T00:00:00Z','batch','jigs',9223372036854775807,0)`)
  const upload = ({ manifest, parts }: { manifest: Manifest; parts: Uint8Array[] }) => {
    const stage = service.startRestore(manifest)
    parts.forEach((part, i) => service.putPart(stage, i, Buffer.from(part).toString('base64')))
    return stage
  }
  return { service, upload, store, reset, notify }
}
afterEach(() => { vi.useRealTimers() })

test('ledger audit rows and reminders survive v2 and mapped v1 restore', async () => {
  const { store, service, upload } = fixture()
  const ledger = createLedger(store)
  const common = { date: '2026-11-01', observedAt: '2026-11-01T01:00:00Z', op: 'upsert', accountId: 'jigs' } as const
  const batch: Batch = { source: 'csv', rows: [
    { ...common, kind: 'withdrawal', amount: '2', method: 'Bank', masked: '***123', status: 'Pending', ref: 'w1' },
    { ...common, kind: 'expense', category: 'VPS', currency: 'IDR', amount: '50000', serverId: 'instabox' },
  ] }
  ledger.apply(batch, ledger.preview(batch).ticket!)
  const row = batch.rows[0]
  if (row.kind !== 'withdrawal') throw new Error()
  const update: Batch = { source: 'manual', rows: [{ ...row, status: 'Paid', observedAt: '2026-11-01T02:00:00Z' }] }
  ledger.apply(update, ledger.preview(update).ticket!)
  const archive = service.exportBackup()
  const stage = upload(readArchive(archive))
  service.applyRestore(stage, service.previewRestore(stage, {}).ticket!)
  expect(service.exportBackup()).toEqual(archive)
  const backup = store.backup()
  backup.accounts.shift()
  const legacy = upload(await splitBackup(Buffer.from(JSON.stringify(backup))))
  service.applyRestore(legacy, service.previewRestore(legacy, { jigs: 'gibrans' }).ticket!)
  expect(store.db.prepare('SELECT accountId FROM finance_reminders').get()?.accountId).toBe('gibrans')
  expect(store.db.prepare(`SELECT count(*) AS n FROM finance_revisions WHERE json_extract(afterRow,'$.accountId')='gibrans'`).get()?.n).toBe(3)
  store.close()
})

test('v1_identity: ownership changes require explicit mapping', async () => {
  const { service, store, upload } = fixture()
  const inventory = store.backup()
  inventory.accounts[0].username = 'different'
  const stage = upload(await splitBackup(Buffer.from(JSON.stringify(inventory))))
  expect(service.previewRestore(stage, {}).ticket).toBeNull()
  expect(store.inventory().accounts[0].username).toBe('')
  const { ticket } = service.previewRestore(stage, { jigs: 'gibrans' })
  service.applyRestore(stage, ticket!)
  expect(store.db.prepare('SELECT accountId FROM finance_day').get()?.accountId).toBe('gibrans')
  store.close()
})

test('v2_roundtrip: multipart, precision, provenance, paused servers', () => {
  const { service, store, upload, reset, notify } = fixture()
  store.saveServer({ ...store.inventory().servers[0], alias: 'private-target', paused: false })
  store.db.exec(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<12000)
    INSERT INTO finance_adjustment SELECT 'id'||i,'2026-11-01','2026-11-01T00:00:00Z','batch','jigs','ref'||i,123456,NULL FROM seq`)
  const archive = service.exportBackup()
  expect(Buffer.from(archive).includes('private-target')).toBe(false)
  const parsed = readArchive(archive)
  expect(parsed.parts.length).toBeGreaterThan(2)
  store.db.exec('DELETE FROM finance_adjustment; DELETE FROM finance_day; DELETE FROM finance_rate')
  const stage = upload(parsed)
  const { ticket } = service.previewRestore(stage, {})
  service.applyRestore(stage, ticket!)
  expect(() => service.applyRestore(stage, ticket!)).toThrow()
  expect(store.inventory().servers.every(s => s.paused && !s.alias)).toBe(true)
  expect(store.db.prepare('SELECT CAST(amount AS TEXT) AS amount FROM finance_day').get()?.amount).toBe('9223372036854775807')
  expect(store.db.prepare('SELECT idrPerUsd,source FROM finance_rate JOIN finance_batches ON batchId=finance_batches.id').get()).toMatchObject({ idrPerUsd: 16500123456, source: 'ocr' })
  expect(reset).toHaveBeenCalledOnce()
  expect(notify).toHaveBeenCalledOnce()
  store.close()
})

test('invalid_parts: order, digest, limits, truncation, expiry, stale and cancelled stages', () => {
  vi.useFakeTimers()
  const { service, store, upload, reset } = fixture()
  const archive = service.exportBackup()
  const parsed = readArchive(archive)
  const { manifest, parts } = parsed
  expect(() => readArchive(archive.slice(0, -1))).toThrow()
  const files = unzipSync(archive)
  expect(() => readArchive(zipSync({ ...files, '../part-1.json': parts[0] }, { level: 0 }))).toThrow()
  expect(() => readArchive(zipSync({ 'manifest.json': files['manifest.json'] }, { level: 0 }))).toThrow()
  expect(() => readArchive(zipSync(files, { level: 9 }))).toThrow()
  expect(() => service.startRestore({ version: 2, parts: Array.from({ length: 64 }, (_, index) => ({ ...manifest.parts[0], index, bytes: 524288 })) })).toThrow()
  for (const index of [1, 0]) {
    const stage = service.startRestore(manifest)
    const corrupted = Buffer.from(parts[0]); corrupted[0] ^= 1
    expect(() => service.putPart(stage, index, corrupted.toString('base64'))).toThrow()
    expect(() => service.previewRestore(stage, {})).toThrow()
  }
  const incomplete = service.startRestore(manifest)
  expect(() => service.previewRestore(incomplete, {})).toThrow()
  for (const action of ['cancel', 'expire', 'stale']) {
    const stage = upload(parsed)
    const { ticket } = service.previewRestore(stage, {})
    if (action === 'cancel') service.cancel(stage)
    if (action === 'expire') vi.advanceTimersByTime(300001)
    if (action === 'stale') store.savePreferences({ ...store.inventory().preferences, cpu: 42 })
    expect(() => service.applyRestore(stage, ticket!)).toThrow()
  }
  expect(reset).not.toHaveBeenCalled()
  expect(store.db.prepare('SELECT count(*) AS n FROM finance_day').get()?.n).toBe(1)
  store.close()
})

test('rollback_restore: FK failure leaves original data and monitor intact', () => {
  const { service, store, upload, reset, notify } = fixture()
  const stage = upload(readArchive(service.exportBackup()))
  const { ticket } = service.previewRestore(stage, {})
  store.db.exec(`CREATE TRIGGER break_restore AFTER INSERT ON finance_day BEGIN UPDATE finance_day SET accountId='missing'; END`)
  const before = service.exportBackup()
  expect(() => service.applyRestore(stage, ticket!)).toThrow()
  expect(service.exportBackup()).toEqual(before)
  expect(reset).not.toHaveBeenCalled()
  expect(notify).not.toHaveBeenCalled()
  store.close()
})
