import { lazy, Suspense, useEffect, useState } from 'react'
import Skeleton from '../Skeleton.tsx'
import { ArrowUpRight, Plus, WalletCards, Coins, Send, ChartSpline } from 'lucide-react'
import type { Query, Row } from '../../shared/finance.ts'
import type { Metric } from '../../shared/report.ts'
import type { Snapshot } from '../../shared/telemetry.ts'
import { useReport, useRows, queryString } from './client.ts'
import './summary.css'

const ImportDialog = lazy(() => import('./ImportDialog.tsx').then((m) => ({ default: m.ImportDialog })))
const Earnings = lazy(() => import('./Earnings.tsx').then((m) => ({ default: m.Earnings })))
const Wallet = lazy(() => import('./Wallet.tsx').then((m) => ({ default: m.Wallet })))
const Withdrawals = lazy(() => import('./Withdrawals.tsx').then((m) => ({ default: m.Withdrawals })))
const Reports = lazy(() => import('./Reports.tsx').then((m) => ({ default: m.Reports })))
const Backup = lazy(() => import('./Backup.tsx').then((m) => ({ default: m.Backup })))

function localDay(timeZone: string) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone }).format(new Date())
}
function lastMonth(today: string): Query {
  const from = new Date(Date.parse(today) - 29 * 86400000).toISOString().slice(0, 10)
  return { from, to: today, unit: 'day', currency: 'USD' }
}
function money(value: string | null, currency: Query['currency']) {
  if (value == null) return '—'
  const [units, fraction = ''] = value.replace(/^-/, '').split('.')
  const sign = value.startsWith('-') ? '−' : ''
  return (
    sign +
    (currency === 'IDR'
      ? 'Rp' + BigInt(units).toLocaleString('id-ID')
      : '$' + BigInt(units).toLocaleString('en-US') + '.' + fraction.padEnd(4, '0'))
  )
}
function note(metric: Metric, timezone: string) {
  if (!metric.asOf) return metric.partial ? 'Belum lengkap' : 'Belum dicatat'
  const stamp = new Date(metric.asOf).toLocaleString('id-ID', {
    timeZone: timezone,
    dateStyle: 'medium',
    timeStyle: 'short',
  })
  return [
    metric.stale ? 'Usang' : null,
    metric.partial ? 'Sebagian' : null,
    metric.source?.toUpperCase(),
    stamp,
  ]
    .filter(Boolean)
    .join(' · ')
}
const cards = [
  ['balance', 'Saldo tercatat', 'wallet'],
  ['today', 'Penghasilan hari ini', 'earnings'],
  ['paidOut', 'Dibayarkan · total', 'withdrawals'],
  ['profit', 'Laba · 30 hari', 'reports'],
] as const
function Summary({ query, timezone, alerts }: { query: Query; timezone: string; alerts: boolean }) {
  const { data, error } = useReport(query)
  if (error)
    return (
      <p role="alert" className="notice">
        {error}
      </p>
    )
  if (!data) return alerts ? null : <Skeleton label="Memuat ringkasan keuangan…" count={4} />
  if (alerts)
    return data.notifications.length ? (
      <section className="panel cc-section">
        <h2>Keuangan</h2>
        <ul>
          {data.notifications.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      </section>
    ) : null
  return (
    <div className="summaryTiles">
      {cards.map(([key, label, target]) => {
        const Icon = { balance: WalletCards, today: Coins, paidOut: Send, profit: ChartSpline }[key]
        const m = data.cards[key]
        return (
          <a key={key} href={'/' + target} data-incomplete={m.stale || m.partial}>
            <span>
              <Icon size={16} aria-hidden />
              {label}
              <ArrowUpRight size={15} aria-hidden />
            </span>
            <strong key={m.value}>{money(m.value, query.currency)}</strong>
            <small>{note(m, timezone)}</small>
            {m.count != null && (
              <small>
                {m.count} dari {data.accounts.length} akun
              </small>
            )}
            {key === 'profit' && (
              <small>
                {data.coverage.observed}/{data.coverage.expected} hari akun ·{' '}
                {m.partial ? 'Sementara' : 'Lengkap'}
              </small>
            )}
          </a>
        )
      })}
    </div>
  )
}

export function Finance({ page, data }: { page: string; data: Snapshot }) {
  const zone = data.preferences.timezone
  const [today, setToday] = useState(() => localDay(zone))
  useEffect(() => {
    const update = () => setToday(localDay(zone))
    update()
    const timer = setInterval(update, 60000)
    return () => clearInterval(timer)
  }, [zone])
  const defaults = lastMonth(today)
  const [filters, setFilters] = useState<Partial<Query>>({})
  const [draft, setDraft] = useState<{ initial?: Row }>()
  const { rows } = useRows(defaults, 'preference')
  const pref = rows[0]
  const summary = {
    ...defaults,
    currency: pref?.kind === 'preference' ? pref.currency : ('USD' as const),
  }
  const query = { ...summary, unit: page === 'reports' ? ('month' as const) : summary.unit, ...filters }
  const edit = (initial?: Row) => setDraft({ initial })
  const props = { query, edit, accounts: data.accounts }
  const valid =
    query.from &&
    query.to &&
    query.from <= query.to &&
    Date.parse(query.to) - Date.parse(query.from) <= 3660 * 86400000
  if (page === 'alerts') return <Summary query={summary} timezone={zone} alerts />
  if (page === 'accounts')
    return (
      <p className="financeLink">
        <a href="/earnings">Lihat performa dan arsip akun →</a>
      </p>
    )
  const overview = page === 'overview'
  return (
    <section className="financeArea">
      <div className="finTop">
        <div>
          <h2>{page === 'settings' ? 'Kurs dan cadangan' : overview ? 'Keuangan' : 'Catatan lokal'}</h2>
          <p>
            {page === 'settings'
              ? 'Atur kurs bertanggal atau mata uang utama melalui Perbarui Data.'
              : 'Manual, OCR, atau CSV · Tidak tersinkron dengan Wallet situs'}
          </p>
        </div>
        <button className="btn primary" onClick={() => edit()}>
          <Plus size={16} aria-hidden />
          Perbarui Data
        </button>
      </div>
      <Suspense fallback={<p role="status">Memuat…</p>}>
        {draft && (
          <ImportDialog
            accounts={data.accounts}
            initial={draft.initial}
            timezone={zone}
            close={() => setDraft(undefined)}
          />
        )}
      </Suspense>
      {overview ? (
        <Summary query={summary} timezone={zone} alerts={false} />
      ) : page === 'settings' ? (
        <Suspense>
          <Backup accounts={data.accounts} />
        </Suspense>
      ) : (
        <>
          <div className="finFilters">
            <label>
              Akun
              <select
                value={query.accountId ?? ''}
                onChange={(e) => setFilters({ ...filters, accountId: e.target.value || undefined })}
              >
                <option value="">Semua akun</option>
                {data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.alias}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Mulai
              <input
                type="date"
                value={query.from}
                onChange={(e) => setFilters({ ...filters, from: e.target.value })}
              />
            </label>
            <label>
              Sampai
              <input
                type="date"
                value={query.to}
                onChange={(e) => setFilters({ ...filters, to: e.target.value })}
              />
            </label>
            <label>
              Interval
              <select
                value={query.unit}
                onChange={(e) => setFilters({ ...filters, unit: e.target.value as Query['unit'] })}
              >
                <option value="day">Harian</option>
                <option value="week">Mingguan</option>
                <option value="month">Bulanan</option>
              </select>
            </label>
            <label>
              Mata uang
              <select
                value={query.currency}
                onChange={(e) =>
                  setFilters({ ...filters, currency: e.target.value as Query['currency'] })
                }
              >
                <option>USD</option>
                <option>IDR</option>
              </select>
            </label>
            {valid && (
              <>
                <a className="btn" download href={'/api/finance/export?' + queryString(query)}>
                  Ekspor CSV
                </a>
                <a className="btn" download href={'/api/finance/summary.csv?' + queryString(query)}>
                  Rekap {query.currency}
                </a>
              </>
            )}
          </div>
          {!valid ? (
            <p role="alert">Pilih tanggal berurutan, maksimal 10 tahun.</p>
          ) : (
            <Suspense fallback={<Skeleton label="Memuat tampilan…" count={2} />}>
              {page === 'earnings' && <Earnings {...props} />}
              {page === 'wallet' && <Wallet {...props} />}
              {page === 'withdrawals' && <Withdrawals {...props} />}
              {page === 'reports' && <Reports {...props} />}
            </Suspense>
          )}
        </>
      )}
    </section>
  )
}
