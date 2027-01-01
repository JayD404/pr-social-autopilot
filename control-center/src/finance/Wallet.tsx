import { ArrowUpRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Query, Row } from '../../shared/finance'
import { decimal, usd } from '../../shared/money'
import type { Metric } from '../../shared/report'
import type { Account } from '../../shared/schema'
import { useReport } from './client'
import './wallet.css'
import Skeleton from '../Skeleton.tsx'

export type WalletProps = { query: Query; edit: (row?: Row) => void; accounts: Account[] }

export function dollars(amount: string | bigint) {
  const [whole, fraction = ''] = decimal(typeof amount === 'bigint' ? amount : usd(amount)).split('.')
  return `$${whole}.${fraction.padEnd(4, '0')}`
}

export function OfficialSite() {
  return (
    <div className="wallet-line wallet-site">
      <p>Periksa akun yang sedang login. Penarikan dan syarat akhirnya hanya di situs resmi.</p>
      <a href="https://pr.social/" target="_blank" rel="noopener noreferrer">
        Buka PR.SOCIAL <ArrowUpRight size={16} aria-hidden="true" />
      </a>
    </div>
  )
}

export function Reminders({ messages }: { messages: string[] }) {
  if (!messages.length) return null
  return (
    <section className="wallet-panel" aria-label="Pengingat lokal">
      <h2>Pengingat lokal</h2>
      <ul>
        {messages.map((message, index) => (
          <li key={index}>{message}</li>
        ))}
      </ul>
    </section>
  )
}

const labels = {
  balance: 'Saldo tercatat',
  inPayout: 'Sedang diproses',
  paidOut: 'Paid out menurut Wallet',
  payoutCount: 'Jumlah pembayaran',
  earned: 'Total penghasilan',
}

function valueOf(metric: Metric | undefined, currency: Query['currency']) {
  if (currency === 'USD') return metric?.value == null ? '—' : dollars(metric.value)
  if (metric?.value != null) return `Rp${BigInt(metric.value).toLocaleString('id-ID')}`
  return metric?.originalUsd == null ? '—' : `${dollars(metric.originalUsd)} (kurs belum tersedia)`
}

function fresh(stamp: string | null, now: number) {
  if (!stamp) return false
  const age = now - Date.parse(stamp)
  return age >= 0 && age <= 86400000
}

function threshold(
  balance: Metric | undefined,
  currency: Query['currency'],
  method: Extract<Row, { kind: 'method' }>,
  now: number,
) {
  const amount = currency === 'USD' ? balance?.value : balance?.originalUsd
  if (
    !balance?.source ||
    balance.partial ||
    amount == null ||
    !method.masked ||
    !method.method ||
    !method.minimum
  )
    return 'Data belum lengkap'
  if (balance.stale || !fresh(balance.asOf, now) || !fresh(method.observedAt, now))
    return 'Perbarui data'
  return usd(amount) >= usd(method.minimum) ? (
    <strong className="wallet-positive">Mencapai minimum</strong>
  ) : (
    'Di bawah minimum'
  )
}

export function Wallet({ query, edit }: WalletProps) {
  const { data, error } = useReport(query)
  const [, refresh] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => refresh((n) => n + 1), 60000)
    return () => window.clearInterval(timer)
  }, [])
  const now = Date.now()
  if (error) return <p role="alert">Wallet gagal dimuat: {error}</p>
  if (!data) return <Skeleton label="Memuat Wallet…" count={query.accountId ? 1 : 3} />
  return (
    <div className="wallet-view">
      <OfficialSite />
      {!data.accounts.length && <p>Tidak ada akun untuk filter ini.</p>}
      <div className="walletCards">
      {data.accounts.map(({ id, alias, stats, methods, archived }, index) => {
        const active = methods.filter((row) => row.kind === 'method' && row.op !== 'clear')
        return (
          <section key={id} aria-label={alias} className="wallet-panel">
            <div className="wallet-line">
              <h2>
                <span aria-hidden className={`avatar tone${index%3}`}>{alias.slice(0,2).toUpperCase()}</span>
                {alias}
                {archived && ' (diarsipkan)'}
              </h2>
              <button
                type="button"
                onClick={() =>
                  edit({
                    kind: 'method',
                    op: 'upsert',
                    accountId: id,
                    date: query.to,
                    observedAt: new Date().toISOString(),
                    method: '',
                    minimum: '',
                    masked: '',
                  })
                }
              >
                Tambah metode
              </button>
            </div>
            <dl className="wallet-stats">
              {Object.entries(labels).map(([field, label]) => {
                const metric = stats[field]
                return (
                  <div key={field} data-field={field}>
                    <dt>{label}</dt>
                    <dd key={metric?.value}>
                      {field === 'payoutCount'
                        ? (metric?.value ?? '—')
                        : valueOf(metric, query.currency)}
                    </dd>
                    {metric?.asOf && (
                      <dd className="wallet-meta">
                        {metric.source} ·{' '}
                        <time dateTime={metric.asOf}>
                          {new Date(metric.asOf).toLocaleString('id-ID')}
                        </time>
                        {(metric.stale || !fresh(metric.asOf, now)) && ' · Usang'}
                        {metric.partial && ' · Parsial'}
                      </dd>
                    )}
                  </div>
                )
              })}
            </dl>
            {!active.length && <p>Belum ada metode penarikan.</p>}
            {active.map(
              (row) =>
                row.kind === 'method' && (
                  <div className="wallet-line wallet-method" key={row.id ?? row.method}>
                    <div>
                      <b>{row.method}</b> <code>{row.masked}</code>
                    </div>
                    <span>Minimum {dollars(row.minimum)}</span>
                    <span>{threshold(stats.balance, query.currency, row, now)}</span>
                    <button
                      type="button"
                      aria-label={`Edit metode ${row.method} ${alias}`}
                      onClick={() => edit(row)}
                    >
                      Edit
                    </button>
                  </div>
                ),
            )}
          </section>
        )
      })}
      </div>
      <Reminders messages={data.notifications} />
    </div>
  )
}
