import { useRef, useState } from 'react'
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
  const active = servers.filter((s) => !s.paused && s.alias)
  const sync = Math.max(0, ...servers.map((s) => health[s.id]?.lastSuccess ?? 0))
  const unread = data.alerts.filter((a) => !a.read)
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
          <h1>Ringkasan</h1>
          <p>
            {sync
              ? `Sinkronisasi terakhir ${dateLabel(sync, preferences.timezone)} · ${preferences.timezone}`
              : 'Inventaris lokal · Belum ada sinkronisasi VM'}
          </p>
        </div>
        {active.length ? (
          <button className="btn" disabled={busy} onClick={() => void refresh(false)}>
            <RefreshCw size={15} />
            {busy ? 'Memperbarui…' : 'Perbarui'}
          </button>
        ) : (
          <a className="btn primary" href="#servers">
            <Settings2 size={16} />
            Atur koneksi
          </a>
        )}
      </div>
      {children}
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
          <a href="#alerts">{unread.length} belum dibaca</a>
        </div>
      )}
      <div className="groupTitle">
        <h2>
          Status akun <span>{accounts.length}</span>
        </h2>
        <a href="#accounts">
          Kelola akun <ArrowUpRight size={15} />
        </a>
      </div>
      <section className="panel roster" aria-label="Status akun">
        <div className="record guide">
          <span>Akun</span>
          <span>Server</span>
          <span>Proses</span>
          <span>Aktivitas terakhir</span>
          <span>Log</span>
        </div>
        {!accounts.length && (
          <div className="blank">
            <a href="#accounts">Tambahkan akun pertama</a>
          </div>
        )}
        {accounts.map((a, i) => {
          const server = servers.find((s) => s.id === a.serverId),
            h = health[a.serverId],
            p = processes[a.id]
          const running = !server || server.paused || !h?.connected || h.stale ? null : p?.running
          return (
            <a
              className="record person"
              key={a.id}
              href={`#logs?account=${encodeURIComponent(a.id)}`}
              aria-label={`Log ${a.alias}`}
            >
              <div className="identity">
                <b className={`avatar tone${i % 3}`}>{a.alias.slice(0, 2).toUpperCase()}</b>
                <div>
                  {a.alias}
                  <small>{a.username ? '@' + a.username.replace(/^@/, '') : 'Tanpa username'}</small>
                </div>
              </div>
              <span className="location">{server?.label ?? 'Belum dipetakan'}</span>
              <span className={'chip ' + (running ? 'online' : running === false ? 'offline' : '')}>
                <i />
                {running
                  ? 'Berjalan'
                  : running === false
                    ? 'Berhenti'
                    : server?.paused
                      ? 'Belum dipantau'
                      : 'Tidak diketahui'}
              </span>
              <div className="last">
                {dateLabel(p?.lastActivity, preferences.timezone)}
                {p?.reason && <small>{p.reason}</small>}
              </div>
              <ChevronRight size={16} />
            </a>
          )
        })}
      </section>
      <div className="groupTitle">
        <h2>
          Kesehatan server <span>{servers.length}</span>
        </h2>
        <a href="#servers">
          Kelola server <ArrowUpRight size={15} />
        </a>
      </div>
      <div className="fleet">
        {servers.map((s) => {
          const h = health[s.id],
            m = h?.sample
          const up = m
            ? `${Math.floor(m.uptime / 86400)}h ${Math.floor(m.uptime / 3600) % 24}j ${Math.floor(m.uptime / 60) % 60}m`
            : '—'
          const status = s.paused
            ? 'Dijeda'
            : h?.connected === false
              ? 'SSH terputus'
              : h?.stale
                ? 'Data lama'
                : h?.connected
                  ? 'Terhubung'
                  : 'Menunggu'
          return (
            <article className="panel machine" key={s.id}>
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
                  ] as const
                ).map(([label, Icon, value]) => (
                  <div key={label}>
                    <span>
                      <Icon size={14} />
                      {label}
                    </span>
                    <strong>{value == null ? '—' : `${Math.round(value)}%`}</strong>
                    <div className="meter">
                      <div style={{ width: `${value ?? 0}%` }} />
                    </div>
                  </div>
                ))}
              </div>
              <footer>
                <Clock3 size={14} />
                Uptime {up}
                <a href={`#logs?server=${encodeURIComponent(s.id)}`}>
                  Lihat log <ChevronRight size={14} />
                </a>
              </footer>
              {(h?.error || s.paused || h?.stale) && (
                <small className="vmNote">
                  {h?.error ||
                    (!s.alias ? 'Atur alias SSH untuk mulai memantau.' : 'Data tidak diperbarui.')}
                  {h?.lastSuccess ? ' Sampel: ' + dateLabel(h.lastSuccess, preferences.timezone) : ''}
                </small>
              )}
            </article>
          )
        })}
      </div>
    </>
  )
}
