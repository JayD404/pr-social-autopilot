import { lazy, Suspense, useRef, useState } from 'react'
import {
  ArrowUpRight,
  ChevronRight,
  Clock3,
  Cpu,
  HardDrive,
  MemoryStick,
  RefreshCw,
  Settings2,
  TriangleAlert,
} from 'lucide-react'
import type { Snapshot } from '../shared/telemetry.ts'
import { dateLabel, mutate } from './api.ts'
import { alertLink } from './Alerts.tsx'
import Skeleton from './Skeleton.tsx'
import WidgetLayout from './WidgetLayout.tsx'
import Operations from './Operations.tsx'
import { duration, severity, swapPercent } from '../shared/resources.ts'
import { readLimits } from './ResourceLimits.tsx'
import {useMember} from './member.ts'
const capacity = (bytes:number) => bytes < 1024 ** 3
  ? `${Math.round(bytes / 1024 ** 2)} MiB`
  : `${(bytes / 1024 ** 3).toLocaleString('id-ID',{maximumFractionDigits:2})} GiB`
const Telemetry = lazy(() => import('./Telemetry.tsx'))

function Rack({ blue }: { blue: boolean }) {
  return (
    <svg
      viewBox="0 0 104 100"
      width="88"
      height="86"
      aria-hidden="true"
      className="rack"
      style={{ color: blue ? '#89b7ff' : 'var(--green)' }}
    >
      {[40, 22, 4].map((y, i) => (
        <g
          key={y}
          transform={`translate(2 ${y})`}
          stroke="currentColor"
          strokeLinejoin="round"
          strokeWidth="1.3"
        >
          <path fill="#17232a" d="M6 22 50 1 94 22V35L50 56 6 35Z" />
          <path fill="currentColor" fillOpacity=".18" d="M6 22 50 1 94 22 50 43Z" />
          <path fill="none" d="M6 22 50 43 94 22M50 43V56M13 32l14 6.6M58 44l26-12" />
          <circle cx="39" cy="44" r="1.6" fill="currentColor" />
          {i === 2 && <path fill="currentColor" stroke="none" d="m35 22 15-7 15 7-15 7z" />}
        </g>
      ))}
    </svg>
  )
}

export default function Overview({ data,children }: { data: Snapshot; children?:React.ReactNode }) {
  const { accounts, servers, health, processes, preferences } = data
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const member=useMember()
  const viewer=member.role==='viewer'
  const active = servers.filter((s) => !s.paused && (viewer || s.alias))
  const sync = Math.max(0, ...servers.map((s) => health[s.id]?.lastSuccess ?? 0))
  const unread = data.alerts.filter((a) => !a.read)
  const [limits] = useState(()=>readLimits('panel-gauges-v1:'+member.id))
  async function refresh(wake: boolean) {
    if (!wake && active.some((s) => s.kind === 'instabox')) {
      dialog.current?.showModal()
      return
    }
    setBusy(true)
    setError('')
    try {
      const results = await Promise.allSettled(
        active.map((s) => mutate('/api/servers/poll', { id: s.id, confirmWake: wake })),
      )
      const failed = active.filter((_, i) => results[i].status === 'rejected')
      if (failed.length)
        setError(
          `Gagal memperbarui ${failed.map((s) => s.label).join(', ')}. Periksa koneksi di menu Server.`,
        )
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className="pageHead">
        <div>
          <h1><span className="pageHue">Ringkasan</span> <span>{active.length ? `${active.length} server dipantau` : 'Pemantauan dijeda'}</span></h1>
          <p>
            {sync
              ? `Sinkronisasi terakhir ${dateLabel(sync, preferences.timezone)} · ${preferences.timezone}`
              : 'Inventaris lokal · Belum ada sinkronisasi VM'}
          </p>
        </div>
        {member.role==='viewer'?null:active.length ? (
          <button className="btn" disabled={busy} onClick={() => void refresh(false)}>
            <RefreshCw size={15} />
            {busy ? 'Memperbarui…' : 'Refresh status server'}
          </button>
        ) : (
          <a className="btn primary" href="/servers">
            <Settings2 size={16} />
            Atur koneksi
          </a>
        )}
      </div>
      <dialog className="wake" aria-labelledby="wakeTitle" ref={dialog}>
        <h2 id="wakeTitle">Perbarui semua server aktif?</h2>
        <p>Koneksi SSH bisa membangunkan Instabox dan memakai kuota waktu.</p>
        <form method="dialog">
          <button className="btn" autoFocus>
            Batal
          </button>
          <button className="btn primary" onClick={() => void refresh(true)}>
            Lanjutkan
          </button>
        </form>
      </dialog>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {unread.length > 0 && (
        <div className="notice">
          <TriangleAlert size={17} />
          <a href={alertLink(unread[0])}>{unread[0].message}</a>
          <a href="/alerts">{unread.length} belum dibaca</a>
        </div>
      )}
      <WidgetLayout widgets={{
      chart: { title:'Grafik server', content:
      <Suspense fallback={<Skeleton label="Memuat grafik server…" />}>
        <Telemetry data={data} />
      </Suspense> },
      accounts: { title:'Status akun', content:
      <section className="panel roster" aria-label="Status akun">
      <div className="groupTitle">
        <h2>
          Status akun <span>{accounts.length}</span>
        </h2>
        <a href="/accounts">
          {viewer?'Lihat akun':'Kelola akun'} <ArrowUpRight size={15} />
        </a>
      </div>
        {!accounts.length && (
          <div className="blank">
            {viewer?'Belum ada akun.':<a href="/accounts">Tambahkan akun pertama</a>}
          </div>
        )}
        {accounts.map((a, i) => {
          const server = servers.find((s) => s.id === a.serverId),
            h = health[a.serverId],
            p = processes[a.id]
          const running = !server || server.paused || !h?.connected || h.stale ? null : p?.running
          const lastError = p?.events.findLast(e => e.type === 'error')
          const condition = p?.events.findLast(e => e.type === 'warning' && /^(Challenge|Restricted)/.test(e.message))
          const pending = unread.filter(alert => alert.accountId === a.id && alert.serverId === a.serverId).length
          return (
            <a
              className="person"
              key={a.id}
              href={`/logs?account=${encodeURIComponent(a.id)}`}
              aria-label={`Log ${a.alias}`}
            >
              <b className={`avatar tone${i % 3}`}>{a.alias.slice(0, 2).toUpperCase()}</b>
              <div className="accountName">{a.alias}
                <small>{server?.label ?? 'Belum dipetakan'}</small>
              </div>
              <span className={'chip ' + (running ? 'online' : running === false ? 'offline' : '')}>
                <i />
                {running
                  ? 'Berjalan'
                  : running === false
                    ? 'Berhenti'
                    : server?.paused
                      ? 'Dijeda'
                      : 'Tidak diketahui'}
              </span>
              <ChevronRight size={16} />
              <div className="accountInfo">
                {!viewer&&<small>{a.username ? '@' + a.username.replace(/^@/, '') : 'Tanpa username'}</small>}
                <small>{p?.lastActivity ? `Aktivitas ${dateLabel(p.lastActivity, preferences.timezone)}` : 'Aktivitas belum tercatat'}</small>
                {p?.reason && <small>{p.reason}</small>}
                {condition && <small className="attention">{condition.message} · {dateLabel(condition.at, preferences.timezone)}</small>}
                {lastError && <small className="attention">Kesalahan terakhir: {lastError.message} · {dateLabel(lastError.at, preferences.timezone)}</small>}
                {pending > 0 && <small className="attention">{pending} peringatan belum dibaca</small>}
              </div>
            </a>
          )
        })}
      </section> },
      ...(children && {finance: {title:'Saldo PR.SOCIAL', content:children}}),
      servers: {title:'Kesehatan server', content:<>
      <div className="groupTitle">
        <h2>
          Kesehatan server <span>{servers.length}</span>
        </h2>
        <a href="/servers">
          {viewer?'Lihat server':'Kelola server'} <ArrowUpRight size={15} />
        </a>
      </div>
      <div className="fleet">
        {servers.map((s) => {
          const h = health[s.id],
            m = h?.sample
          const up = m ? duration(m.uptime) : 'belum terukur'
          const memory = m?.memory
          const status = h?.recovery === 'confirmation' ? 'Perlu konfirmasi'
            : h?.recovery === 'waiting' ? 'Menunggu percobaan ulang'
            : h?.recovery === 'retrying' ? 'Menghubungkan ulang'
            : s.paused
            ? 'Dijeda'
            : h?.connected === false
              ? 'SSH terputus'
              : h?.stale
                ? 'Data lama'
                : h?.connected
                  ? 'Terhubung'
                  : 'Menunggu'
          return (
            <article className="panel machine" key={s.id} data-kind={s.kind}>
              <div className="machineHead">
                <div>
                  <h3>{s.label}</h3>
                  <p className={status === 'Terhubung' ? 'online' : ''}>
                    <i />
                    {status}
                    <span>·</span>
                    {accounts.filter((a) => a.serverId === s.id).length} akun
                  </p>
                </div>
                <Rack blue={s.kind === 'lightsail'} />
              </div>
              <div className="meters">
                {(
                  [
                    ['CPU', Cpu, m?.cpu],
                    ['RAM', MemoryStick, m?.ram],
                    ['Disk', HardDrive, m?.disk],
                    ['Swap', MemoryStick, swapPercent(memory)],
                  ] as const
                ).map(([label, Icon, value]) => (
                   <div key={label} className="resource" data-level={severity(value, limits[label])}>
                    <svg className="dial" viewBox="0 0 48 48" aria-hidden="true">
                      <circle cx="24" cy="24" r="20" />
                      {value != null && <circle cx="24" cy="24" r="20" pathLength="100"
                        strokeDasharray="100" strokeDashoffset={100 - Math.min(100, Math.max(0,value))} />}
                    </svg>
                    <span>
                      {label}
                    </span>
                    <Icon size={16} />
                    <strong key={value == null ? 'missing' : Math.round(value)}>{value == null ? '—' : `${Math.round(value)}%`}</strong>
                    <small>{label === 'Swap' && memory?.swapTotal === 0 ? 'Nonaktif' : severity(value,limits[label])}</small>
                  </div>
                ))}
              </div>
              <div className="machineDetail">
                {memory && <span>RAM {capacity(memory.used)} / {capacity(memory.total)} · Swap {memory.swapTotal ? `${capacity(memory.swapUsed)} / ${capacity(memory.swapTotal)}` : 'nonaktif'}</span>}
                <span>Heartbeat SSH terakhir: {h?.lastSuccess ? dateLabel(h.lastSuccess, preferences.timezone) : 'belum tercatat'}</span>
                {h?.retryAt && <span>Coba lagi: {dateLabel(h.retryAt, preferences.timezone)}</span>}
              </div>
              <footer>
                <Clock3 size={14} />
                Uptime {up}
                <a href={`/logs?server=${encodeURIComponent(s.id)}`}>
                  Lihat log <ChevronRight size={14} />
                </a>
              </footer>
              {(h?.error || s.paused || h?.stale) && (
                <small className="vmNote">
                  {h?.error ||
                    (!viewer && !s.alias ? 'Atur alias SSH untuk mulai memantau.' : 'Data tidak diperbarui.')}
                  {h?.stale && ' Data lama.'}
                </small>
              )}
            </article>
          )
        })}
      </div></> },
      operations: {title:'Operasional', content:<Operations data={data}/>},
      }} />
    </>
  )
}
