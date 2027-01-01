import { z } from 'zod'

export const amount = z.string().regex(/^\d{1,12}(?:\.\d{1,8})?$/)
export const reading = z.object({
  amount: amount.nullable(), at: z.number().int().nonnegative(), failed: z.boolean(),
  checkedAt: z.number().int().nonnegative().optional(),
  status: z.enum(['Aktif', 'Suspicious', 'Restricted', 'Tidak diketahui']),
})
export type Reading = z.infer<typeof reading>
export const rawBalance = z.object({
  username: z.string().trim().min(1).max(100),
  balance: amount,
  status: z.enum(['active', 'suspicious', 'restricted', 'unknown']),
  checkedAt: z.number().int().nonnegative(),
})
export type RawBalance = z.infer<typeof rawBalance>
const threshold = z.union([z.literal(''), amount.refine(v => amount.safeParse(v).success && units(v) > 0n)])
export const balanceSettingsSchema = z.strictObject({
  limit: threshold,
  overrides: z.record(z.string(), threshold),
  minutes: z.union([z.literal(15), z.literal(30), z.literal(60)]),
  enabled: z.boolean(),
})
export type BalanceSettings = z.infer<typeof balanceSettingsSchema>
export function units(value: string) {
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole + fraction.padEnd(8, '0'))
}
export function dollars(value: bigint | null) {
  if (value === null) return '—'
  const digits = String(value).padStart(9, '0')
  return `$${digits.slice(0, -8)}.${digits.slice(-8).replace(/0+$/, '').padEnd(2, '0')}`
}

export function assess(sample: Reading | undefined, threshold: string, minutes: number, now: number) {
  const stale = !!sample && sample.amount !== null && now - sample.at > minutes * 120000
  const last = sample?.amount == null ? null : units(sample.amount)
  const value = stale || sample?.failed || (sample && sample.at > now) ? null : last
  const limit = threshold ? units(threshold) : null
  const status = sample?.status ?? 'Tidak diketahui'
  const issue = status === 'Suspicious' || status === 'Restricted'
  const ready = value !== null && limit !== null && value >= limit && status === 'Aktif'
  const label = sample?.failed ? 'Gagal membaca' : stale ? 'Data usang' : value === null ? 'Belum ada data'
    : status !== 'Aktif' ? 'Periksa akun' : limit === null ? 'Belum diatur' : ready ? 'Siap WD' : 'Di bawah batas'
  return { value, last, limit, status, issue, ready, label, stale }
}

export function transition(above: boolean, row: ReturnType<typeof assess>) {
  if (row.limit === null) return { above: false, notify: false }
  if (row.value === null) return { above, notify: false }
  return { above: row.value >= row.limit, notify: row.ready && !above }
}
