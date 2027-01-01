import { usd } from '../../shared/money'
import Skeleton from '../Skeleton.tsx'
import type { Row } from '../../shared/finance'
import { useReport, useRows } from './client'
import { dollars, OfficialSite, Reminders, type WalletProps } from './Wallet'

type Rate = Extract<Row, { kind: 'rate' }>

export function Withdrawals(props: WalletProps) {
  return props.query.currency === 'IDR' ? <WithRates {...props} /> : <History {...props} rates={[]} />
}

function WithRates(props: WalletProps) {
  // /rows only returns dates inside the filter. Include earlier rates up to the API's range limit.
  const to = props.query.to
  const from = new Date(Date.parse(to) - 3660 * 86400000).toISOString().slice(0, 10)
  const { rows, error } = useRows({ ...props.query, from, accountId: undefined }, 'rate')
  const rates = rows.filter((row) => row.kind === 'rate').sort((a, b) => b.date.localeCompare(a.date))
  return (
    <>
      {error && <p role="alert">Kurs gagal dimuat: {error}</p>}
      <History {...props} rates={rates} />
    </>
  )
}

function History({ query, accounts, edit, rates }: WalletProps & { rates: Rate[] }) {
  const { rows, error, loading } = useRows(query, 'withdrawal')
  const report = useReport(query)
  const names = new Map(accounts.map((account) => [account.id, account.alias]))
  const history = rows
    .filter((row) => row.kind === 'withdrawal')
    .sort((a, b) => b.date.localeCompare(a.date) || b.observedAt.localeCompare(a.observedAt))
    .map((row) => {
      const rate = rates.find((rate) => rate.date <= row.date)
      const amount = usd(row.amount)
      // USD and the rate are each scaled by 10^6. Keep full precision until display.
      return { row, amount, rupiah: rate ? amount * usd(rate.idrPerUsd) : null }
    })
  const paid = history.filter(({ row }) => row.status === 'Paid')
  const total = paid.reduce((sum, entry) => sum + entry.amount, 0n)
  const converted = paid.some((entry) => entry.rupiah == null)
    ? null
    : paid.reduce((sum, entry) => sum + (entry.rupiah ?? 0n), 0n)
  function money(amount: bigint, rupiah: bigint | null) {
    if (query.currency === 'USD') return dollars(amount)
    if (rupiah == null) return `${dollars(amount)} (kurs belum tersedia)`
    return `Rp${((rupiah + 500000000000n) / 1000000000000n).toLocaleString('id-ID')} (${dollars(amount)})`
  }
  function add() {
    edit({
      kind: 'withdrawal',
      accountId: query.accountId ?? (accounts.length === 1 ? accounts[0].id : ''),
      date: query.to,
      observedAt: new Date().toISOString(),
      op: 'upsert',
      amount: '',
      method: '',
      masked: '',
      status: 'Pending',
    })
  }
  return (
    <div className="wallet-view">
      <OfficialSite />
      <section className="wallet-panel">
        <div className="wallet-line">
          <h2>Riwayat penarikan</h2>
          <button type="button" onClick={add}>
            Catat penarikan
          </button>
        </div>
        <p>Catatan lokal tidak mengubah saldo atau total Paid out menurut Wallet.</p>
        {error ? (
          <p role="alert">Riwayat gagal dimuat: {error}</p>
        ) : loading ? <Skeleton label="Memuat penarikan…" /> : !history.length ? (
          <p>Belum ada penarikan dalam periode ini.</p>
        ) : (
          <>
            <div className="wallet-line wallet-total">
              <span>WD tercatat berstatus Paid ({paid.length})</span>
              <strong key={total.toString()}>{paid.length ? money(total, converted) : '—'}</strong>
              <div className="wdCounts">
                {(['Paid', 'Pending', 'Rejected'] as const).map(status => (
                  <span key={status} data-status={status}>{status} · {history.filter(({row}) => row.status === status).length}</span>
                ))}
              </div>
            </div>
            <div className="wallet-scroll" role="region" tabIndex={0} aria-label="Riwayat penarikan">
              <table aria-label="Penarikan lokal">
                <thead>
                  <tr>
                    {[
                      'Tanggal',
                      'Akun',
                      'Referensi',
                      'Metode / jaringan',
                      'Tujuan',
                      'Nominal',
                      'Status',
                      'Tindakan',
                    ].map((label) => (
                      <th key={label} scope="col">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {history.map(({ row, amount, rupiah }) => (
                    <tr key={row.id}>
                      <th scope="row">{row.date}</th>
                      <td>{names.get(row.accountId) ?? row.accountId}</td>
                      <td>{row.ref || '—'}</td>
                      <td>{row.method}</td>
                      <td>
                        <code>{row.masked}</code>
                      </td>
                      <td>{money(amount, rupiah)}</td>
                      <td>
                        <strong data-status={row.status}>{row.status}</strong>
                      </td>
                      <td>
                        <button
                          type="button"
                          aria-label={`Edit penarikan ${row.ref || row.date}`}
                          onClick={() => edit(row)}
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
      {report.error && <p role="alert">Pengingat gagal dimuat: {report.error}</p>}
      {report.data && <Reminders messages={report.data.notifications} />}
    </div>
  )
}
