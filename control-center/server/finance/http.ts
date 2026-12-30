import { Router } from 'express'
import { z } from 'zod'
import { batchSchema, querySchema, rowSchema, type Query } from '../../shared/finance.ts'
import { exportCsv, template } from '../../shared/finance-csv.ts'
import type { Store } from '../store.ts'
import type { Ledger } from './ledger.ts'
import { report } from './report.ts'

function period(input: unknown) {
  return querySchema.refine((q) => Date.parse(q.to) - Date.parse(q.from) <= 3660 * 86400000).parse(input)
}

export function financeRouter(store: Store, ledger: Ledger, notify: () => void) {
  const router = Router()
  router.get('/report', (req, res) => {
    const q = period(req.query)
    const { accounts, preferences } = store.inventory()
    res.json(report(ledger, q, new Date(), accounts, preferences.timezone))
  })
  function select(q: Query) {
    return ledger
      .read(q)
      .filter(
        (r) =>
          r.date >= q.from &&
          r.date <= q.to &&
          (!q.accountId || ('accountId' in r && r.accountId === q.accountId)),
      )
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) ||
          b.observedAt.localeCompare(a.observedAt) ||
          a.id.localeCompare(b.id),
      )
  }
  router.get('/rows', (req, res) => {
    const { cursor, kind, limit, ...filters } = req.query
    const offset = z.coerce
      .number()
      .int()
      .nonnegative()
      .parse(cursor ?? 0)
    const size = z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .parse(limit ?? 100)
    const type =
      kind === undefined
        ? undefined
        : z.enum(rowSchema.options.map((s) => s.shape.kind.value)).parse(kind)
    const q = period(filters)
    const rows =
      type === 'preference'
        ? ledger
            .read(q)
            .filter((r) => r.kind === 'preference')
            .sort((a, b) => b.observedAt.localeCompare(a.observedAt))
        : select(q).filter((r) => !type || r.kind === type)
    res.json({
      rows: rows.slice(offset, offset + size),
      next: offset + size < rows.length ? String(offset + size) : null,
      revision: ledger.revision(),
    })
  })
  router.get('/template/:kind', (req, res) => {
    const kind = z
      .enum(['day', 'stat', 'linked', 'adjustment', 'expense', 'withdrawal'])
      .parse(req.params.kind)
    res.attachment(`${kind}.csv`).send(template(kind))
  })
  router.get('/export', (req, res) => {
    const q = period(req.query)
    res.attachment(`keuangan-${q.from}-${q.to}.csv`).send(exportCsv(select(q)))
  })
  router.get('/summary.csv', (req, res) => {
    const q = period(req.query)
    const { accounts, preferences } = store.inventory()
    const { series } = report(ledger, q, new Date(), accounts, preferences.timezone)
    const csv = [
      'date,unit,currency,earnings,adjustments,expenses,profit,partial',
      ...series.map((s) =>
        [s.date, q.unit, q.currency, s.earnings, s.adjustments, s.expenses, s.profit, s.partial].join(
          ',',
        ),
      ),
    ]
    res.attachment(`laporan-${q.unit}-${q.currency}.csv`).send(csv.join('\r\n'))
  })
  router.post('/preview', (req, res) => {
    res.json(ledger.preview(batchSchema.parse(req.body)))
  })
  router.post('/apply', (req, res) => {
    const { batch, ticket } = z
      .strictObject({ batch: batchSchema, ticket: z.string().min(1).max(128) })
      .parse(req.body)
    const revision = ledger.revision()
    try {
      const result = ledger.apply(batch, ticket)
      if (result.revision !== revision) notify()
      res.json(result)
    } catch {
      res
        .status(409)
        .json({ message: 'Data atau pratinjau sudah berubah. Periksa dan pratinjau ulang.' })
    }
  })
  return router
}
