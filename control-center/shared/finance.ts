import { z } from 'zod'
import { idSchema } from './schema.ts'
import { usd } from './money.ts'

export const statFields = [
  'balance',
  'inPayout',
  'paidOut',
  'payoutCount',
  'earned',
  'today',
  'todayTasks',
  'month',
  'monthTasks',
  'allTime',
  'allTimeTasks',
  'total',
  'inProgress',
  'onReview',
  'rejected',
  'paid',
  'approved',
  'approvalRate',
  'trusted',
  'streak',
  'badge',
  'progress',
  'goal',
  'networkEarned',
] as const
export const moneyFields = new Set<string>([
  'balance',
  'inPayout',
  'paidOut',
  'earned',
  'today',
  'month',
  'allTime',
  'networkEarned',
])
const currency = z.enum(['USD', 'IDR'])
const safeText = (v: string) =>
  !/-----BEGIN|ibssh_|\b(?:password|passphrase|token|cookie|sessionid|authorization|secret|api[_ -]?key|otp|security code)\s*[:=]|\bbearer\s+|https?:\/\//i.test(
    v,
  )
const text = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^@\p{Cc}]+$/u)
  .refine(safeText)
const masked = z
  .string()
  .trim()
  .regex(/^[\w.+-]{0,6}(?:\*{2,12}|•{2,12}|…|\.{3})[\w.+-]{0,6}$/)
const integer = z
  .string()
  .regex(/^\d{1,19}$/)
  .refine((v) => /^\d{1,19}$/.test(v) && BigInt(v) <= 9223372036854775807n)
const signed = z.string().refine((v) => {
  try {
    usd(v)
    return true
  } catch {
    return false
  }
}, 'Nominal tidak valid atau di luar batas.')
const amount = signed.refine((v) => !v.startsWith('-'), 'Nominal harus nonnegatif.')
const common = {
  id: idSchema.optional(),
  date: z.iso.date(),
  observedAt: z.iso.datetime().refine((v) => /T\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v)),
  op: z.enum(['upsert', 'clear']),
  confirmed: z.boolean().optional(),
}
const account = { ...common, accountId: idSchema }
const decision = z.literal('distinct').optional()
export const rowSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({
      ...account,
      kind: z.literal('stat'),
      field: z.enum(statFields),
      value: text,
      network: text.optional(),
    }),
    z.strictObject({
      ...account,
      kind: z.literal('linked'),
      network: text,
      handle: z
        .string()
        .regex(/^@?[\w.-]{1,64}$/)
        .refine(safeText),
      followers: z.int().nonnegative(),
      tasks: z.int().nonnegative(),
      status: text,
    }),
    z.strictObject({ ...account, kind: z.literal('day'), amount, provisional: z.boolean() }),
    z.strictObject({
      ...account,
      kind: z.literal('adjustment'),
      ref: text,
      amount: signed,
      included: z.boolean().nullable(),
    }),
    z.strictObject({
      ...account,
      kind: z.literal('withdrawal'),
      ref: text.optional(),
      amount,
      method: text,
      masked,
      status: z.enum(['Pending', 'Paid', 'Rejected']),
      decision,
    }),
    z.strictObject({
      ...common,
      kind: z.literal('expense'),
      accountId: idSchema.optional(),
      serverId: idSchema.optional(),
      category: text,
      currency,
      amount: z.string(),
      decision,
    }),
    z.strictObject({ ...account, kind: z.literal('method'), method: text, minimum: amount, masked }),
    z.strictObject({
      ...common,
      kind: z.literal('rate'),
      idrPerUsd: amount.refine((v) => /[1-9]/.test(v)),
    }),
    z.strictObject({ ...common, kind: z.literal('preference'), currency }),
    z.strictObject({ ...account, kind: z.literal('archive'), archived: z.boolean() }),
  ])
  .superRefine((row, ctx) => {
    const invalid = (field: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [field], message })
    if (row.op === 'clear' && (!row.id || !row.confirmed))
      invalid('confirmed', 'Pilih ID dan konfirmasi penghapusan.')
    if (
      row.kind === 'expense' &&
      !(row.currency === 'IDR' ? integer : amount).safeParse(row.amount).success
    )
      invalid('amount', 'Nominal tidak valid untuk mata uang ini.')
    if (row.kind === 'stat') {
      if ((row.field === 'networkEarned') !== !!row.network)
        invalid('network', 'Jaringan hanya wajib untuk penghasilan jaringan.')
      if (row.field === 'trusted' || row.field === 'badge') return
      const percent = row.field === 'approvalRate'
      const schema = moneyFields.has(row.field) || percent ? amount : integer
      if (!schema.safeParse(row.value).success || (percent && usd(row.value) > 100000000n))
        invalid('value', 'Nilai statistik tidak valid.')
    }
  })
// Mirror the local extractor at the trust boundary; OCR cannot submit arbitrary labels or settings.
const ocrNetwork = /^(Instagram|TikTok|Facebook|YouTube|Telegram|Twitter|X|Threads|VK)$/i
const ocrMethod = /^(PayPal|Payeer|USDT|TRC20|BEP20|BTC|LTC|TON|Binance|PerfectMoney)$/i
const sensitive =
  /password|passcode|session|cookie|token|secret|security|private|otp|authorization|api[_-]?key/i
export const batchSchema = z
  .strictObject({ source: z.enum(['manual', 'ocr', 'csv']), rows: z.array(rowSchema).min(1).max(1000) })
  .superRefine(({ source, rows }, ctx) => {
    if (source !== 'ocr') return
    rows.forEach((row, index) => {
      const reject = (field: string) =>
        ctx.addIssue({
          code: 'custom',
          path: ['rows', index, field],
          message: 'Bidang tidak diizinkan untuk OCR.',
        })
      if (row.op !== 'upsert') reject('op')
      if ('ref' in row && row.ref && (!/^[\w.-]{1,48}$/.test(row.ref) || sensitive.test(row.ref)))
        reject('ref')
      if ('network' in row && row.network && !ocrNetwork.test(row.network)) reject('network')
      if ('method' in row && !ocrMethod.test(row.method)) reject('method')
      switch (row.kind) {
        case 'day':
        case 'withdrawal':
        case 'method':
        case 'adjustment':
          break
        case 'stat':
          if (row.field === 'trusted' && !/^(yes|no|trusted|untrusted)$/i.test(row.value))
            reject('value')
          if (
            row.field === 'badge' &&
            !/^(bronze|silver|gold|platinum|diamond|beginner|expert)$/i.test(row.value)
          )
            reject('value')
          break
        case 'linked':
          if (!/^(Active|Inactive|Linked|Disabled|Pending)$/i.test(row.status)) reject('status')
          if (sensitive.test(row.handle) || !/[a-z]/i.test(row.handle)) reject('handle')
          break
        default:
          reject('kind')
      }
    })
  })
export const querySchema = z
  .strictObject({
    accountId: idSchema.optional(),
    from: z.iso.date(),
    to: z.iso.date(),
    unit: z.enum(['day', 'week', 'month']),
    currency,
  })
  .refine((q) => q.from <= q.to, 'Rentang tanggal tidak valid.')

export type Row = z.infer<typeof rowSchema>
export type Batch = z.infer<typeof batchSchema>
export type Source = Batch['source']
export type Query = z.infer<typeof querySchema>
export type SavedRow = Row & {
  id: string
  source: Source
  recordedAt: string
  lockedRate?: string | null
  serverLabel?: string
}
export type FinanceNotification = {
  accountId: string
  kind: 'threshold' | 'status'
  rowId: string
  message: string
  recordedAt: string
}
export type Issue = { index: number; field: string; message: string }
export type Change = {
  index: number
  before: Row | null
  after: Row | null
  action: 'add' | 'update' | 'clear' | 'skip'
}
export type Preview = { ticket: string | null; changes: Change[]; issues: Issue[] }
export type Receipt = { added: number; updated: number; skipped: number; revision: number }
