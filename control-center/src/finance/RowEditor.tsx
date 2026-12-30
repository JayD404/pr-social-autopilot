import { moneyFields, statFields, type Row } from '../../shared/finance'
import type { Account } from '../../shared/schema'

export const kinds = {
  day: 'Penghasilan harian',
  stat: 'Statistik akun',
  linked: 'Akun tertaut',
  adjustment: 'Penyesuaian',
  withdrawal: 'Penarikan (WD)',
  expense: 'Biaya',
  method: 'Metode penarikan',
  rate: 'Kurs',
  preference: 'Mata uang tampilan',
  archive: 'Arsip akun',
} satisfies Record<Row['kind'], string>

const stats = {
  balance: 'Saldo',
  inPayout: 'Dalam penarikan',
  paidOut: 'Sudah dibayarkan',
  payoutCount: 'Jumlah penarikan',
  earned: 'Total penghasilan',
  today: 'Penghasilan hari ini',
  todayTasks: 'Tugas hari ini',
  month: 'Penghasilan 30 hari',
  monthTasks: 'Tugas 30 hari',
  allTime: 'Penghasilan sepanjang waktu',
  allTimeTasks: 'Tugas sepanjang waktu',
  total: 'Semua tugas',
  inProgress: 'Berjalan',
  onReview: 'Ditinjau',
  rejected: 'Ditolak',
  paid: 'Dibayar',
  approved: 'Disetujui',
  approvalRate: 'Tingkat persetujuan (%)',
  trusted: 'Tepercaya',
  streak: 'Hari beruntun',
  badge: 'Lencana',
  progress: 'Progres',
  goal: 'Target',
  networkEarned: 'Penghasilan jaringan',
} satisfies Record<(typeof statFields)[number], string>

const fields = {
  day: ['amount', 'provisional'],
  stat: ['field', 'network', 'value'],
  linked: ['network', 'handle', 'followers', 'tasks', 'status'],
  adjustment: ['ref', 'amount', 'included'],
  withdrawal: ['ref', 'amount', 'method', 'masked', 'status', 'decision'],
  expense: ['serverId', 'category', 'currency', 'amount', 'decision'],
  method: ['method', 'minimum', 'masked'],
  rate: ['idrPerUsd'],
  preference: ['currency'],
  archive: ['archived'],
} satisfies Record<Row['kind'], string[]>

export type Draft = {
  kind: Row['kind']
  values: Record<string, string>
  uncertain?: string[]
  reviewed?: boolean
}

export function draft(kind: Row['kind'], data: object): Draft {
  const values: Record<string, string> = {
    field: 'balance',
    currency: 'USD',
    provisional: 'false',
    archived: 'true',
  }
  for (const [key, value] of Object.entries(data)) if (value != null) values[key] = String(value)
  return { kind, values }
}

// Only project editable fields: saved rows can also carry audit metadata.
export function inputRow({ kind, values: v }: Draft) {
  const result: Record<string, unknown> = {
    kind,
    date: v.date,
    observedAt: v.observedAt,
    op: v.op || 'upsert',
  }
  if (v.id) result.id = v.id
  if (v.op === 'clear') result.confirmed = v.confirmed === 'true'
  if (kind !== 'rate' && kind !== 'preference' && v.accountId) result.accountId = v.accountId
  for (const key of fields[kind]) {
    const value = v[key]?.trim()
    if (key === 'network' && kind === 'stat' && v.field !== 'networkEarned') continue
    if (key === 'included' && !value) result[key] = null
    if (!value) continue
    if (['followers', 'tasks'].includes(key) && /^\d+$/.test(value)) result[key] = Number(value)
    else if (['included', 'provisional', 'archived'].includes(key) && /^(true|false)$/.test(value))
      result[key] = value === 'true'
    else result[key] = value
  }
  return result
}

export function localTime(iso: string, timezone: string) {
  if (!iso || !Number.isFinite(Date.parse(iso))) return ''
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    dateStyle: 'short',
    timeStyle: 'medium',
  })
    .format(new Date(iso))
    .replace(' ', 'T')
}

function utc(local: string, timezone: string) {
  if (!local) return ''
  const target = Date.parse(local + 'Z')
  if (!Number.isFinite(target)) return ''
  let instant = target
  for (let i = 0; i < 2; i++) {
    const wall = localTime(new Date(instant).toISOString(), timezone)
    instant += target - Date.parse(wall + 'Z')
  }
  const iso = new Date(instant).toISOString()
  return localTime(iso, timezone) === new Date(target).toISOString().slice(0, 19) ? iso : ''
}

export function Observation({
  value,
  timezone,
  change,
}: {
  value: string
  timezone: string
  change: (iso: string) => void
}) {
  return (
    <label>
      Waktu observasi ({timezone})
      <input
        type="datetime-local"
        step="1"
        value={localTime(value, timezone)}
        onChange={(e) => change(utc(e.target.value, timezone))}
      />
    </label>
  )
}

export function AccountPicker({
  accounts,
  value,
  optional,
  change,
}: {
  accounts: Account[]
  value: string
  optional?: boolean
  change: (id: string) => void
}) {
  return (
    <label>
      Akun
      <select value={value || ''} onChange={(e) => change(e.target.value)}>
        <option value="">{optional ? 'Biaya bersama' : 'Pilih akun'}</option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.alias} · {a.id}
          </option>
        ))}
      </select>
    </label>
  )
}

export function RowEditor({
  row,
  accounts,
  timezone,
  change,
  locked,
  ocr,
}: {
  row: Draft
  accounts: Account[]
  timezone: string
  change: (next: Draft) => void
  locked?: boolean
  ocr?: boolean
}) {
  const { kind, values: v } = row
  function update(patch: Record<string, string>) {
    change({ ...row, reviewed: false, values: { ...v, confirmed: '', decision: '', ...patch } })
  }
  const text = (key: string, label: string, placeholder?: string) => (
    <label>
      {label}
      <input
        value={v[key] || ''}
        placeholder={placeholder}
        onChange={(e) => update({ [key]: e.target.value })}
      />
    </label>
  )
  const select = (key: string, label: string, options: Record<string, string>) => (
    <label>
      {label}
      <select value={v[key] || ''} onChange={(e) => update({ [key]: e.target.value })}>
        {Object.entries(options).map(([value, name]) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
  const check = (key: string, label: string) => (
    <label className="cc-check">
      <input
        type="checkbox"
        checked={v[key] === 'true'}
        onChange={(e) => update({ [key]: String(e.target.checked) })}
      />
      {label}
    </label>
  )
  return (
    <div className="cc-grid">
      {!ocr && kind !== 'rate' && kind !== 'preference' && (
        <AccountPicker
          accounts={accounts}
          value={v.accountId}
          optional={kind === 'expense'}
          change={(accountId) => update({ accountId })}
        />
      )}
      <label>
        Tanggal situs
        <input type="date" value={v.date || ''} onChange={(e) => update({ date: e.target.value })} />
      </label>
      {!ocr && (
        <Observation
          value={v.observedAt}
          timezone={timezone}
          change={(observedAt) => update({ observedAt })}
        />
      )}
      {kind === 'stat' && (
        <>
          {select('field', 'Statistik', stats)}
          {v.field === 'networkEarned' && text('network', 'Jaringan')}
          {text('value', moneyFields.has(v.field) ? 'Nilai (USD)' : 'Nilai')}
        </>
      )}
      {kind === 'linked' && (
        <>
          {text('network', 'Jaringan')}
          {text('handle', 'Handle')}
          {text('followers', 'Pengikut')}
          {text('tasks', 'Jumlah tugas')}
          {text('status', 'Status akun')}
        </>
      )}
      {kind === 'expense' && (
        <>
          {text('category', 'Kategori')}
          {text('serverId', 'ID server (opsional)')}
        </>
      )}
      {(kind === 'expense' || kind === 'preference') &&
        select('currency', 'Mata uang', { USD: 'USD', IDR: 'IDR' })}
      {fields[kind].includes('amount') &&
        text('amount', `Nominal (${kind === 'expense' ? v.currency : 'USD'})`)}
      {kind === 'day' && check('provisional', 'Sementara (Counting)')}
      {kind === 'adjustment' && (
        <>
          {text('ref', 'Referensi')}
          {select('included', 'Sudah termasuk total harian?', {
            '': 'Belum diketahui',
            true: 'Ya',
            false: 'Tidak',
          })}
        </>
      )}
      {(kind === 'withdrawal' || kind === 'method') && (
        <>
          {text('method', 'Metode')}
          {text('masked', 'Tujuan tersamar', 'ab***12')}
        </>
      )}
      {kind === 'withdrawal' && (
        <>
          {text('ref', 'Referensi (opsional)')}
          {select('status', 'Status WD', {
            '': 'Pilih status',
            Pending: 'Pending',
            Paid: 'Paid',
            Rejected: 'Rejected',
          })}
        </>
      )}
      {kind === 'method' && text('minimum', 'Minimum (USD)')}
      {kind === 'rate' && text('idrPerUsd', 'Rupiah per USD')}
      {kind === 'archive' &&
        select('archived', 'Tindakan', { true: 'Arsipkan akun', false: 'Pulihkan akun' })}
      {locked ? <span>ID: {v.id}</span> : text('id', 'ID catatan lama (untuk koreksi)')}
      {!v.id &&
        (kind === 'expense' || kind === 'withdrawal') &&
        select('decision', 'Jika ada duplikat', {
          '': 'Periksa dahulu',
          distinct: 'Konfirmasi transaksi berbeda',
        })}
      {v.id && (
        <>
          {select('op', 'Operasi', { upsert: 'Perbarui', clear: 'Hapus' })}
          {v.op === 'clear' && check('confirmed', 'Saya konfirmasi penghapusan')}
        </>
      )}
      {!!row.uncertain?.length && (
        <label className="cc-wide cc-check cc-warning">
          <input
            type="checkbox"
            checked={!!row.reviewed}
            onChange={(e) => change({ ...row, reviewed: e.target.checked })}
          />
          Saya sudah memeriksa: {row.uncertain.join(', ')}
        </label>
      )}
    </div>
  )
}
