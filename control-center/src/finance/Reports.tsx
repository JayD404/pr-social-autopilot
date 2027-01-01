import { Bar, BarChart, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Query, Row } from '../../shared/finance.ts'
import type { Account } from '../../shared/schema.ts'
import { useReport, useRows } from './client.ts'
import './reports.css'
import Skeleton from '../Skeleton.tsx'

type Props = { query: Query; edit: (row?: Row) => void; accounts: Account[] }
const fields = {
  earnings: 'Pendapatan',
  adjustments: 'Penyesuaian',
  expenses: 'Biaya',
  profit: 'Laba',
} as const
const keys = Object.keys(fields) as (keyof typeof fields)[]

function money(value: string | null, currency: Query['currency']) {
  if (value == null) return '—'
  if (currency === 'IDR') return `Rp${BigInt(value).toLocaleString('id-ID')}`
  const [whole, fraction = ''] = value.split('.')
  return `$${whole}.${fraction.padEnd(4, '0')}`
}

function Entries({ query, edit, accounts, kind }: Props & { kind: 'expense' | 'adjustment' | 'rate' }) {
  const { rows, error } = useRows(kind === 'rate' ? { ...query, accountId: undefined } : query, kind)
  const label = { expense: 'Biaya', adjustment: 'Penyesuaian', rate: 'Kurs' }[kind]
  function add() {
    const base = { date: query.to, observedAt: new Date().toISOString(), op: 'upsert' as const }
    if (kind === 'rate') edit({ ...base, kind, idrPerUsd: '' })
    else if (kind === 'expense')
      edit({
        ...base,
        kind,
        accountId: query.accountId,
        category: '',
        currency: query.currency,
        amount: '',
      })
    else
      edit({
        ...base,
        kind,
        accountId: query.accountId ?? accounts[0]?.id ?? '',
        ref: '',
        amount: '',
        included: null,
      })
  }
  return (
    <section className="report-panel">
      <header>
        <h2>{label}</h2>
        <button className="btn" type="button" onClick={add}>
          Tambah {label.toLowerCase()}
        </button>
      </header>
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        !rows.length && <p>Belum ada {label.toLowerCase()} pada periode ini.</p>
      )}
      {rows.map((row) => {
        if (row.kind !== 'expense' && row.kind !== 'adjustment' && row.kind !== 'rate') return null
        const owner =
          row.kind === 'rate'
            ? 'Semua akun'
            : row.accountId
              ? (accounts.find((a) => a.id === row.accountId)?.alias ?? row.accountId)
              : 'Bersama'
        const name =
          row.kind === 'expense' ? row.category : row.kind === 'adjustment' ? row.ref : '1 USD'
        return (
          <div key={row.id} className="report-entry">
            <div>
              <strong>{name}</strong>
              <p>
                {row.date} · {owner}
                {row.kind === 'expense' && row.serverId && ` · ${row.serverId}`}
              </p>
            </div>
            <div>
              {row.kind === 'rate'
                ? `Rp${row.idrPerUsd}`
                : money(row.amount, row.kind === 'expense' ? row.currency : 'USD')}
              {row.kind === 'adjustment' && (
                <p>
                  {row.included === null
                    ? 'Belum direkonsiliasi'
                    : row.included
                      ? 'Sudah termasuk'
                      : 'Dihitung terpisah'}
                </p>
              )}
            </div>
            <div className="report-actions">
              <button
                className="btn"
                type="button"
                aria-label={`Edit ${name} ${row.date}`}
                onClick={() => edit(row)}
              >
                Edit
              </button>
              <button
                className="btn"
                type="button"
                aria-label={`Hapus ${name} ${row.date}`}
                onClick={() => edit({ ...row, op: 'clear', confirmed: false })}
              >
                Hapus
              </button>
            </div>
          </div>
        )
      })}
    </section>
  )
}

export function Reports(props: Props) {
  const { query, edit } = props
  const { data, error } = useReport(query)
  const interval = { day: 'harian', week: 'mingguan', month: 'bulanan' }[query.unit]
  if (error) return <p role="alert">Laporan gagal dimuat: {error}</p>
  if (!data) return <Skeleton label="Memuat laporan…" />
  const { coverage, cards, series } = data
  const plotted = series.filter(p => p.earnings !== null || p.expenses !== null)
  const amount = (value: string | null) => money(value, query.currency)
  return (
    <div className="finance-reports">
      <section className="report-panel">
        <h2>Laba periode</h2>
        <p>
          {query.from} – {query.to} · {coverage.observed}/{coverage.expected} hari-akun tercatat
        </p>
        <dl>
          {keys.map((key) => (
            <div key={key} data-field={key}>
              <dt>
                {fields[key]}
                {cards[key].partial && (key === 'profit' ? ' sementara' : ' (subtotal)')}
              </dt>
              <dd key={cards[key].value}>{amount(cards[key].value)}</dd>
            </div>
          ))}
        </dl>
        {query.accountId && (
          <p>Biaya bersama belum dialokasikan. Hanya biaya langsung akun ini yang dikurangi.</p>
        )}
        {coverage.missingRate && (
          <p>Kurs belum tersedia. Nominal tanpa kurs tidak masuk subtotal {query.currency}.</p>
        )}
        {coverage.provisional && <p>Penghasilan masih dihitung (Counting).</p>}
        {coverage.unresolved && <p>Penyesuaian yang belum direkonsiliasi tidak masuk laba.</p>}
      </section>
      <section className="report-panel">
        <h2>
          Pendapatan vs biaya {interval} · {query.currency}
        </h2>
        {plotted.length > 0 && <p>{plotted.length} dari {series.length} periode memiliki pendapatan atau biaya tercatat.</p>}
        {plotted.length > 0 && (
          <ResponsiveContainer width="100%" height={plotted.length <= 6 ? 150 : 195}>
            <BarChart
              data={plotted.map((p) => ({
                ...p,
                income: p.earnings == null ? null : Number(p.earnings),
                cost: p.expenses == null ? null : Number(p.expenses),
              }))}
            >
              <XAxis dataKey="date" tickFormatter={(v) => query.unit === 'month' ? v.slice(0, 7) : v.slice(5)} stroke="var(--muted)" fontSize={12} />
              <YAxis width="auto" />
              <Tooltip
                contentStyle={{ background: 'var(--panel)', borderColor: 'var(--line)' }}
                formatter={(_, name, item) => [
                  amount(item.dataKey === 'income' ? item.payload.earnings : item.payload.expenses),
                  name,
                ]}
              />
              <Legend />
              <Bar
                dataKey="income"
                name="Pendapatan"
                fill="var(--green)"
                maxBarSize={40}
                isAnimationActive={false}
              />
              <Bar
                dataKey="cost"
                name="Biaya"
                fill="#efb16d"
                maxBarSize={40}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        )}
        <div
          className="report-scroll"
          role="region"
          aria-label={`Rincian laba ${interval}`}
          tabIndex={0}
        >
          <table>
            <thead>
              <tr>
                <th scope="col">Periode</th>
                {keys.map((k) => (
                  <th scope="col" key={k}>
                    {fields[k]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {series.map((p) => (
                <tr key={p.date}>
                  <th scope="row">
                    {query.unit === 'month' ? p.date.slice(0, 7) : p.date}
                    {p.partial && ' · sementara'}
                  </th>
                  {keys.map((k) => (
                    <td key={k}>{amount(p[k])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          — Tidak ada data atau konversi belum tersedia. Periode mengikuti batas tanggal yang dipilih.
        </p>
      </section>
      <div className="entryCards">
      <Entries {...props} kind="expense" />
      <Entries {...props} kind="adjustment" />
      <Entries {...props} kind="rate" />
      <section className="report-panel">
        <h2>Arsip akun</h2>
        {data.accounts.map((a) => (
          <div className="report-entry" key={a.id}>
            <strong>{a.alias}</strong>
            <button
              className="btn"
              type="button"
              onClick={() =>
                edit({
                  kind: 'archive',
                  accountId: a.id,
                  archived: !a.archived,
                  date: query.to,
                  observedAt: new Date().toISOString(),
                  op: 'upsert',
                })
              }
            >
              {a.archived ? 'Pulihkan akun' : 'Arsipkan akun'}
            </button>
          </div>
        ))}
      </section>
      </div>
    </div>
  )
}
