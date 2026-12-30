import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Query, Row } from '../../shared/finance.ts'
import type { Report } from '../../shared/report.ts'
import type { Account } from '../../shared/schema.ts'
import { AccountStats, amount, Provenance } from './AccountStats.tsx'
import { useReport } from './client.ts'
import './earnings.css'

const periods = { day: 'harian', week: 'mingguan (mulai Senin)', month: 'bulanan' }
const compact = new Intl.NumberFormat('id-ID', { notation: 'compact', maximumSignificantDigits: 3 })

function Trend({ report, query }: { report: Report; query: Query }) {
  const { series, coverage, cards } = report
  const { currency, unit } = query
  // Only chart coordinates use floating point; labels and the table retain the exact report values.
  const points = series.map((row) => ({
    ...row,
    y: row.earnings === null ? null : Number(row.earnings),
  }))
  const partial = coverage.observed < coverage.expected || cards.earnings.partial
  return (
    <section className="earn-panel">
      <div className="earn-head">
        <div>
          <h2>Penghasilan {periods[unit]}</h2>
          <p>
            {query.from} – {query.to} · {currency}
          </p>
        </div>
        <div className="earn-total">
          <b>{amount(cards.earnings.value, currency)}</b>
          <Provenance metric={cards.earnings} />
        </div>
      </div>
      <div className="earn-coverage">
        <span className={partial ? 'earn-warning' : ''}>
          {partial ? 'Cakupan parsial' : 'Cakupan'}: {coverage.observed} dari {coverage.expected}{' '}
          hari-akun
        </span>
        {coverage.provisional && <span>Angka sementara</span>}
        {coverage.missingRate && <span>Kurs belum lengkap</span>}
      </div>
      <figure>
        {points.some((p) => p.y !== null) ? (
          <ResponsiveContainer width="100%" height={235}>
            <LineChart data={points} margin={{ top: 14, right: 14, bottom: 4, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="4 4" />
              <XAxis
                dataKey="date"
                tickFormatter={(date) => (unit === 'month' ? date.slice(0, 7) : date.slice(5))}
                tickLine={false}
                stroke="var(--muted)"
                minTickGap={28}
                fontSize={12}
              />
              <YAxis
                tickFormatter={(n) => compact.format(n)}
                width={65}
                axisLine={false}
                tickLine={false}
                stroke="var(--muted)"
                fontSize={12}
              />
              <Tooltip
                isAnimationActive={false}
                content={({ active, payload }) => {
                  const point = payload?.[0]?.payload
                  return active && point ? (
                    <div className="earn-tip">
                      <small>{point.date}</small>
                      {amount(point.earnings, currency)}
                      {point.partial && ' · Parsial'}
                    </div>
                  ) : null
                }}
              />
              <Line
                type="linear"
                dataKey="y"
                name="Penghasilan"
                stroke="var(--green)"
                strokeWidth={2.5}
                dot={{ r: 3, fill: 'var(--panel)' }}
                connectNulls={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <p className="earn-empty">
            Belum ada nilai untuk ditampilkan. Periksa rentang tanggal dan kurs.
          </p>
        )}
        <figcaption>Celah grafik dan tanda — berarti nilai belum tersedia, bukan nol.</figcaption>
      </figure>
      <details>
        <summary>Tabel penghasilan</summary>
        <div className="earn-scroll" role="region" aria-label="Rincian periode" tabIndex={0}>
          <table aria-label="Penghasilan per periode">
            <thead>
              <tr>
                <th scope="col">Awal periode</th>
                <th scope="col">Nilai ({currency})</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {series.map((row) => (
                <tr key={row.date}>
                  <th scope="row">{row.date}</th>
                  <td>{amount(row.earnings, currency)}</td>
                  <td>{row.earnings === null ? 'Belum ada' : row.partial ? 'Parsial' : 'Lengkap'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  )
}

export function Earnings({
  query,
  accounts,
  edit,
}: {
  query: Query
  accounts: Account[]
  edit: (row?: Row) => void
}) {
  const { data, error } = useReport(query)
  if (error) return <p role="alert">{error}</p>
  if (!data) return <p aria-busy="true">Memuat penghasilan…</p>
  const selected = data.accounts.find((a) => a.id === query.accountId)
  const names = new Map(accounts.map((a) => [a.id, a.alias]))
  return (
    <div className="earnings">
      <Trend report={data} query={query} />
      {selected ? (
        <AccountStats account={selected} currency={query.currency} edit={edit} />
      ) : (
        <section className="earn-panel">
          <h2>Perbandingan akun</h2>
          <p>
            {accounts.length
              ? 'Pilih akun di filter untuk melihat tugas, profil, dan jaringan.'
              : 'Tambahkan akun di inventaris terlebih dahulu.'}
          </p>
          {data.accounts.map((account) => (
            <div key={account.id} className="earn-account">
              <div>
                <b>{names.get(account.id) ?? account.alias}</b>
                <small>
                  {account.id}
                  {account.archived && ' · Diarsipkan'}
                </small>
              </div>
              <div>
                <b>{amount(account.earnings.value, query.currency)}</b>
                <Provenance metric={account.earnings} />
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  )
}
