import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, CircleAlert, Info, Pause, Play, Search, TriangleAlert } from 'lucide-react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Server } from '../shared/schema.ts'
import type { LogEvent, Sample, Snapshot } from '../shared/telemetry.ts'
import './activity.css'

const periods = { '1 jam': 1, '24 jam': 24, '7 hari': 168 }
const metrics = { reviews: 'Masuk review', cpu: 'CPU', ram: 'RAM', disk: 'Disk' }
const levels = { info: 'Info', warn: 'Peringatan', error: 'Kesalahan' }
const icons = { info: Info, warn: TriangleAlert, error: CircleAlert }
const number = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 })
type Metric = keyof typeof metrics
type Props = { data: Snapshot; mode: 'activity' | 'logs'; accountId?: string; serverId?: string }

function demoEvents(at: number, index: number): LogEvent[] {
  const examples = [
    ['info', 'Aktivitas runner'], ['info', 'Menunggu 12 detik'],
    ['warn', 'Respons lambat, mencoba kembali'], ['info', 'Tugas masuk review'],
    ['error', 'Koneksi terputus'], ['info', 'Koneksi tersambung kembali'],
  ] as const
  return Array.from({ length: 18 }, (_, i) => {
    const [level, message] = examples[(i + index) % examples.length]
    return { id: `demo-${i}`, at: at - (17 - i) * 90000 - index * 15000, level, message, type: 'other' }
  })
}

function series(history: Sample[], server: Server, account: string, metric: Metric, start: number, end: number) {
  const samples = history.filter(s => s.serverId === server.id && s.at >= start && s.at <= end)
    .sort((a, b) => a.at - b.at)
  const points: { at: number; value: number | null }[] = []
  let count = 0, total = 0, peak = 0, missing = false
  for (const sample of samples) {
    const previous = points.at(-1)
    // Keep elapsed time proportional, but never draw across missed polls.
    if (previous && sample.at - previous.at > server.interval * 1500) {
      points.push({ at: (previous.at + sample.at) / 2, value: null })
      missing = true
    }
    let value: number | null
    if (metric !== 'reviews') value = sample[metric]
    else {
      const counts = account ? [sample.reviews[account]] : Object.values(sample.reviews)
      value = counts.length && counts.every(Number.isFinite) ? counts.reduce((sum, n) => sum + n, 0) : null
    }
    points.push({ at: sample.at, value })
    if (value === null) missing = true
    else {
      count++
      total += value
      peak = Math.max(peak, value)
    }
  }
  return { points, count, total, peak, missing }
}

function Trend({ server, history, account, metric, start, end, stamp, tick }: {
  server: Server; history: Sample[]; account: string; metric: Metric; start: number; end: number
  stamp: Intl.DateTimeFormat; tick: Intl.DateTimeFormat
}) {
  const { points, count, total, peak, missing } = useMemo(
    () => series(history, server, account, metric, start, end), [history, server, account, metric, start, end])
  const reviews = metric === 'reviews'
  const summary = !count ? '' : reviews ? `${number.format(total)} tugas masuk review` :
    `Rata-rata ${number.format(total / count)}%, tertinggi ${number.format(peak)}%`
  return <figure className="activity-trend">
    <div className="activity-row">
      <h3>{server.label}</h3>
      <a href={`/logs?server=${encodeURIComponent(server.id)}${account ? `&account=${encodeURIComponent(account)}` : ''}`} aria-label={`Lihat log ${server.label}`}>
        Lihat log <ArrowUpRight size={14} aria-hidden="true" />
      </a>
    </div>
    {count > 0 && <ResponsiveContainer width="100%" height={count < 6 ? 110 : 166} minWidth={0}>
      <LineChart data={points} accessibilityLayer title={`${metrics[metric]} · ${server.label}`} margin={{ top: 10, right: 12, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 4" />
        <XAxis dataKey="at" type="number" scale="time" domain={[start, end]} tickFormatter={tick.format}
          tickLine={false} axisLine={false} minTickGap={32} stroke="var(--muted)" />
        <YAxis width={42} domain={[0, reviews ? Math.max(1, peak) : 100]} allowDecimals={false}
          unit={reviews ? '' : '%'} tickLine={false} axisLine={false} stroke="var(--muted)" />
        <Tooltip labelFormatter={at => stamp.format(Number(at))} cursor={{ stroke: 'var(--muted)' }}
          contentStyle={{ background: 'var(--panel)', borderColor: 'var(--line)', borderRadius: 8 }} />
        <Line dataKey="value" name={metrics[metric]} unit={reviews ? ' tugas' : '%'} stroke="var(--green)"
          type="basis" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
          dot={false} activeDot={{ r: 4, fill: 'var(--green)', stroke: 'var(--panel)', strokeWidth: 2 }}
          connectNulls={false} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>}
    <figcaption>{count ? <><strong>{summary}</strong> dari {number.format(count)} sampel.
      {missing && ' Ada celah data.'}</> : 'Belum ada sampel untuk metrik ini. Coba periode yang lebih panjang.'}</figcaption>
  </figure>
}

export default function Activity({ data, mode, accountId = '', serverId = '' }: Props) {
  const [server, setServer] = useState(serverId)
  const [account, setAccount] = useState(accountId)
  const [hours, setHours] = useState(24)
  const [metric, setMetric] = useState<Metric>('reviews')
  const [level, setLevel] = useState('')
  const [query, setQuery] = useState('')
  const [paused, setPaused] = useState<{ processes: Snapshot['processes']; at: number } | null>(null)
  const [clock, setClock] = useState(Date.now)
  const feed = useRef<HTMLOListElement>(null)
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [])
  const timeZone = data.preferences.timezone
  const stamp = useMemo(() => new Intl.DateTimeFormat('id-ID', {
    timeZone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }), [timeZone])
  const tick = useMemo(() => new Intl.DateTimeFormat('id-ID', hours > 24 ?
    { timeZone, day: 'numeric', month: 'short' } : { timeZone, hour: '2-digit', minute: '2-digit' }), [hours, timeZone])
  const end = useMemo(() => Math.max(clock, Date.now()), [clock, data])
  const duration = hours * 3600000
  const accounts = data.accounts.filter(a => !server || a.serverId === server)
  const selected = accounts.filter(a => !account || a.id === account)
  const servers = data.servers.filter(s => (!server || s.id === server) && (!account || selected[0]?.serverId === s.id))
  const processes = paused?.processes ?? data.processes
  const preview = mode === 'logs' && location.host === '127.0.0.1:3107'
  const demo = preview && new URLSearchParams(location.search).get('demo') === '1'
  const [demoAt] = useState(Date.now)
  const search = query.trim().toLowerCase()
  const rows = selected.flatMap(a => {
    const label = servers.find(s => s.id === a.serverId)?.label
    const events = demo ? demoEvents(demoAt, data.accounts.indexOf(a)) : processes[a.id]?.events ?? []
    return events.filter(e => e.at >= (paused?.at ?? end) - duration &&
      (!level || e.level === level) && `${a.alias} ${label} ${e.message}`.toLowerCase().includes(search))
      .map(event => ({ event, account: a, label }))
  }).sort((a, b) => b.event.at - a.event.at)
  const newest = rows[0]?.event
  useEffect(() => {
    if (!paused && feed.current) feed.current.scrollTop = 0
  }, [paused, newest?.at, newest?.id, rows.length, query, level, hours, server, account])

  return <div className="activity-view">
    <search className="activity-filters" aria-label="Filter sumber dan waktu">
      <label htmlFor="activity-server">Server<select id="activity-server" value={server} onChange={e => {
        setServer(e.target.value)
        if (e.target.value && selected[0]?.serverId !== e.target.value) setAccount('')
      }}>
        <option value="">Semua server</option>
        {server && !data.servers.some(s => s.id === server) && <option disabled value={server}>Server tidak tersedia</option>}
        {data.servers.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
      </select></label>
      <label htmlFor="activity-account">Akun<select id="activity-account" value={account} onChange={e => setAccount(e.target.value)}>
        <option value="">Semua akun</option>
        {account && !selected.length && <option disabled value={account}>Akun tidak tersedia</option>}
        {accounts.map(a => <option key={a.id} value={a.id}>{a.alias}</option>)}
      </select></label>
      <fieldset><legend>Periode</legend><div className="activity-options">
        {Object.entries(periods).map(([name, value]) => <label key={name}>
          <input type="radio" name="activity-period" checked={hours === value} onChange={() => setHours(value)} />{name}
        </label>)}
      </div></fieldset>
    </search>
    {mode === 'activity' && <section className="panel activity-panel">
      <div className="activity-row">
        <h2>Riwayat sampel</h2>
        <div className="activity-options" role="group" aria-label="Metrik">
          {(Object.keys(metrics) as Metric[]).map(key => <button key={key} type="button" aria-pressed={key === metric}
            onClick={() => setMetric(key)}>{metrics[key]}</button>)}
        </div>
      </div>
      <p>{metric === 'reviews' ? 'Jumlah tugas per sampel, bukan bukti pembayaran.' : 'Persentase pemakaian seluruh server.'} Celah berarti data tidak tersedia.</p>
      <div className="sampleCards">
      {servers.map(s => <Trend key={s.id} server={s} account={account} history={data.history} metric={metric}
        start={end - duration} end={end} stamp={stamp} tick={tick} />)}
      </div>
      {!servers.length && <p className="activity-empty">Tidak ada server untuk pilihan ini.</p>}
    </section>}
    <section className="panel activity-panel">
      <div className="activity-row">
        <h2>Log terbaru{demo && ' · Data simulasi'}</h2>
        <button type="button" className="btn" onClick={() => setPaused(paused ? null : { processes, at: Date.now() })}>
          {paused ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}
          {paused ? 'Lanjutkan gulir' : 'Jeda gulir'}
        </button>
      </div>
      <search className="activity-filters" aria-label="Filter log">
        <label htmlFor="activity-search" className="activity-search">Cari log
          <Search size={15} aria-hidden="true" />
          <input id="activity-search" type="search" placeholder="Pesan, akun, atau server" value={query}
            spellCheck={false} autoCapitalize="none" autoCorrect="off" onChange={e => setQuery(e.target.value)} />
        </label>
        <label htmlFor="activity-level">Tingkat masalah<select id="activity-level" value={level} onChange={e => setLevel(e.target.value)}>
          <option value="">Semua tingkat</option>
          {Object.entries(levels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select></label>
      </search>
      <p>{rows.length} baris · {timeZone} · {paused ? `Dijeda pada ${stamp.format(paused.at)}` : 'Maksimal 200 baris terakhir per sumber'}
        {preview && <a className="log-demo" href={demo ? '/logs' : '/logs?demo=1'}>{demo ? 'Keluar dari simulasi' : 'Lihat contoh log'}</a>}
      </p>
      {rows.length ? <ol className="activity-feed" tabIndex={0} ref={feed} aria-label="Log menurut waktu">
        {rows.map(({ event, account: a, label }) => {
          const Icon = icons[event.level]
          return <li key={`${a.id}:${event.id}`}>
            <time dateTime={new Date(event.at).toISOString()}>{stamp.format(event.at)}</time>
            <span className={`activity-${event.level}`}><Icon size={14} aria-hidden="true" />{levels[event.level]}</span>
            <div>{a.alias}<small>{label}</small></div>
            <code>{event.message}</code>
          </li>
        })}
      </ol> : <p className="activity-empty">{search || level ? 'Tidak ada log yang cocok. Ubah pencarian atau tingkat masalah.' : 'Belum ada log untuk sumber dan periode ini.'}</p>}
    </section>
  </div>
}
