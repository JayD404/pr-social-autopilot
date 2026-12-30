import type { Query, Row } from '../../shared/finance.ts'
import type { AccountReport, Metric } from '../../shared/report.ts'

type Currency = Query['currency']
const source = { manual: 'Manual', csv: 'CSV', ocr: 'OCR' }
const clock = new Intl.DateTimeFormat('id-ID', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Jakarta',
})

export function amount(value: string | null, currency: Currency) {
  if (value === null) return '—'
  if (currency === 'IDR') return `Rp ${BigInt(value).toLocaleString('id-ID')}`
  const [whole, fraction = ''] = value.split('.')
  return `$${BigInt(whole).toLocaleString('en-US')}.${fraction.padEnd(4, '0')}`
}

function Observed({ at }: { at: string }) {
  return <time dateTime={at}>{clock.format(new Date(at))} WIB</time>
}

export function Provenance({ metric }: { metric?: Metric }) {
  if (!metric) return null
  return (
    <small className="earn-origin">
      {metric.source && <span>{source[metric.source]}</span>}
      {!metric.source && metric.asOf && <span>Berbagai sumber</span>}
      {metric.asOf && <Observed at={metric.asOf} />}
      {metric.stale && <strong>Usang (&gt;24 jam)</strong>}
      {metric.partial && <strong>Parsial</strong>}
    </small>
  )
}

const tasks = {
  total: 'Semua tugas',
  inProgress: 'Berjalan',
  onReview: 'Ditinjau',
  rejected: 'Ditolak',
  paid: 'Dibayar',
  todayTasks: 'Tugas hari ini',
  today: 'Penghasilan hari ini',
  monthTasks: 'Tugas 30 hari',
  month: 'Penghasilan 30 hari',
  allTimeTasks: 'Tugas sepanjang waktu',
  allTime: 'Penghasilan sepanjang waktu',
}
const profile = {
  approved: 'Disetujui',
  approvalRate: 'Tingkat persetujuan',
  trusted: 'Status tepercaya',
  streak: 'Streak',
  badge: 'Badge',
  progress: 'Progres badge',
  goal: 'Target badge',
}

function Stat({
  label,
  metric,
  currency,
  percent,
}: {
  label: string
  metric?: Metric
  currency?: Currency
  percent?: boolean
}) {
  const value = metric?.value ?? null
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {currency ? amount(value, currency) : value === null ? '—' : value + (percent ? '%' : '')}
        {currency === 'IDR' && metric?.originalUsd && (
          <small>Asli {amount(metric.originalUsd, 'USD')}</small>
        )}
        <Provenance metric={metric} />
      </dd>
    </div>
  )
}

export function AccountStats({
  account,
  currency,
  edit,
}: {
  account: AccountReport
  currency: Currency
  edit: (row?: Row) => void
}) {
  const { stats, archived, linked, networks } = account
  const progress = stats.progress?.value
  const goal = stats.goal?.value
  function toggleArchive() {
    const now = new Date()
    edit({
      kind: 'archive',
      op: 'upsert',
      accountId: account.id,
      archived: !archived,
      date: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(now),
      observedAt: now.toISOString(),
    })
  }
  return (
    <section className="earn-panel">
      <div className="earn-head">
        <div>
          <h2>Detail {account.alias}</h2>
          <small>
            ID {account.id}
            {archived && ' · Diarsipkan'}
          </small>
        </div>
        <button type="button" className="btn" onClick={toggleArchive}>
          {archived ? 'Pulihkan akun' : 'Arsipkan akun'}
        </button>
      </div>
      <p>Statistik saat observasi terakhir, bukan total rentang laporan. Waktu observasi dalam WIB.</p>
      {(
        [
          ['My Tasks', tasks],
          ['Profile', profile],
        ] as const
      ).map(([title, labels]) => (
        <section key={title} aria-label={title}>
          <h3>{title}</h3>
          <dl className="earn-stats">
            {Object.entries(labels).map(([field, label]) => (
              <Stat
                key={field}
                label={label}
                metric={stats[field]}
                currency={['today', 'month', 'allTime'].includes(field) ? currency : undefined}
                percent={field === 'approvalRate'}
              />
            ))}
          </dl>
          {title === 'Profile' && progress && goal && Number(goal) > 0 && (
            <progress aria-label="Progres badge" max={Number(goal)} value={Number(progress)} />
          )}
        </section>
      ))}
      <h3>Penghasilan per jaringan</h3>
      {Object.keys(networks).length ? (
        <dl className="earn-stats">
          {Object.entries(networks).map(([name, metric]) => (
            <Stat key={name} label={name} metric={metric} currency={currency} />
          ))}
        </dl>
      ) : (
        <p>Belum ada rincian jaringan.</p>
      )}
      <h3>Akun tertaut</h3>
      {!linked.length && <p>Belum ada akun tertaut.</p>}
      {linked.map(
        (row) =>
          row.kind === 'linked' && (
            <div key={row.id ?? `${row.network}:${row.handle}`} className="earn-link">
              <div>
                <b>
                  {row.network} · {row.handle}
                </b>
                <small className="earn-origin">
                  {'source' in row && typeof row.source === 'string' && (
                    <span>{row.source.toUpperCase()}</span>
                  )}
                  <Observed at={row.observedAt} />
                  {Date.now() - Date.parse(row.observedAt) > 86400000 && (
                    <strong>Usang (&gt;24 jam)</strong>
                  )}
                </small>
              </div>
              <span>{row.followers.toLocaleString('id-ID')} pengikut</span>
              <span>{row.tasks.toLocaleString('id-ID')} tugas</span>
              <span>{row.status}</span>
            </div>
          ),
      )}
    </section>
  )
}
