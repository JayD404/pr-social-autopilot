import { useEffect, useId, useState } from 'react'
import { Activity, ChevronDown, Cpu, Database, MemoryStick, RefreshCw, Server } from 'lucide-react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { OperationsReport } from '../server/observations.ts'
import type { Snapshot } from '../shared/telemetry.ts'
import { dateLabel } from './api.ts'
import './operations.css'

const missing = 'Tidak diketahui'
const states = { up: 'Berhasil', down: 'Gagal', paused: 'Dijeda', unknown: missing }
const keys = Object.keys(states) as (keyof typeof states)[]
const statuses = { ongoing: 'Masih gagal', recovered: 'Pulih', unknown: 'Pemulihan belum terverifikasi' }
const number = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 })
function percent(value: number | null) {
  if (value === null) return missing
  if (value > 0 && value < 0.01) return '<0,01%'
  if (value > 99.99 && value < 100) return '>99,99%'
  return `${number.format(value)}%`
}
const size = (bytes: number | null) => bytes === null ? missing : `${number.format(bytes / 1048576)} MiB`
function duration(ms: number) {
  const seconds = Math.floor(ms / 1000)
  return [[Math.floor(seconds / 86400), 'hari'], [Math.floor(seconds / 3600) % 24, 'jam'],
    [Math.floor(seconds / 60) % 60, 'menit'], [seconds % 60, 'detik']]
    .filter(([value]) => value).map(pair => pair.join(' ')).join(' ') || (ms ? '<1 detik' : '0 detik')
}

function SystemHealth({ system: s, zone }: { system: OperationsReport['system']; zone: string }) {
  const fields = {
    'Penjadwal terakhir aktif': s.schedulerAt === null ? missing : dateLabel(s.schedulerAt, zone),
    'Percobaan ulang berikutnya': s.nextRetryAt === null ? missing : dateLabel(s.nextRetryAt, zone),
    'VM dijeda': `${s.paused} dari ${s.targets}`, 'Cadangan terakhir': s.backupAt === null ? missing : dateLabel(s.backupAt, zone),
    Tunnel: s.tunnel === null ? missing : s.tunnel ? 'Terhubung' : 'Terputus', 'Versi terpasang': s.release ?? missing,
    'Rilis terakhir': s.deployedAt === null ? missing : dateLabel(s.deployedAt,zone),
  }
  return <>
    <div className="ops-health">
      <section>
        <h3><Activity size={19} aria-hidden />Aplikasi dashboard</h3>
        <p>Aktif selama {duration(s.uptimeSeconds * 1000)}</p>
        <dl>
          <div><dt><Cpu/>CPU rata-rata (1 inti)</dt><dd>{percent(s.cpuPercent)}</dd></div>
          <div><dt><MemoryStick/>RAM aplikasi</dt><dd>{size(s.rssBytes)}</dd></div>
          <div><dt><Database/>Ukuran SQLite</dt><dd>{size(s.sqliteBytes)}</dd></div>
        </dl>
      </section>
      <section>
        <h3><Server size={19} aria-hidden />Mesin host</h3>
        <p>Aktif selama {duration(s.hostUptimeSeconds * 1000)}</p>
        <dl><div><dt>RAM terpakai</dt><dd>{size(s.hostUsedBytes)}</dd></div>
          <div><dt>Total RAM</dt><dd>{size(s.hostTotalBytes)}</dd></div>
          {s.hostTotalBytes > 0 && <div><dt>Penggunaan</dt><dd>{percent(100*s.hostUsedBytes/s.hostTotalBytes)}</dd></div>}</dl>
        {s.hostTotalBytes > 0 && <meter aria-label="Penggunaan RAM host" value={s.hostUsedBytes} max={s.hostTotalBytes} />}
      </section>
    </div>
    <details><summary>Pemantauan dan infrastruktur<ChevronDown size={16}/></summary>
      <dl>{Object.entries(fields).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </details>
    <details><summary>Riwayat rilis<ChevronDown size={16}/></summary>
      {s.deployments.length ? <ol>{s.deployments.map((release,index) =>
        <li key={index}>{release.version} · {dateLabel(release.at,zone)}</li>)}</ol> : <p>Belum ada bukti rilis dari host panel.</p>}
    </details>
  </>
}

type Summary = OperationsReport['servers'][string]['day']
function DailyTrend({ day, zone }: { day: Summary; zone: string }) {
  const clock = new Intl.DateTimeFormat('id-ID', { timeZone: zone, hour: '2-digit', minute: '2-digit' })
  const points = day.timeline.map(({ at, up, down }) => ({
    at, value: up + down ? 100 * up / (up + down) : null,
  }))
  return <section className="ops-plot">
    <h4>Ketersediaan selama 24 jam terakhir</h4>
    {day.availability === null ? <div className="ops-empty">
      <Activity aria-hidden size={24} />
      <p>Belum ada waktu teramati dalam 24 jam terakhir.</p>
    </div> : <div className="ops-trend">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 10, right: 18, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 5" />
          <XAxis dataKey="at" tickFormatter={at => clock.format(at)} tickLine={false} axisLine={false} minTickGap={24} />
          <YAxis domain={[0, 100]} tickFormatter={v => `${v}%`} tickLine={false} axisLine={false} width={46} />
          <Tooltip labelFormatter={at => dateLabel(Number(at), zone)} formatter={v => percent(Number(v))}
            contentStyle={{ background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10 }} />
          <Line name="Ketersediaan" dataKey="value" stroke="var(--green)" strokeWidth={2} dot={{ r: 2 }}
            connectNulls={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>}
  </section>
}

function Timeline({ summary, day, zone }: { summary: Summary; day: Summary; zone: string }) {
  const caption = useId()
  const { timeline, incidents, incidentCount } = summary
  const width = timeline[1].at - timeline[0].at
  const range = summary === day ? '24 jam' : '7 hari'
  const tick = new Intl.DateTimeFormat('id-ID', { timeZone: zone, ...(summary === day
    ? { hour: '2-digit', minute: '2-digit' } : { weekday: 'short' }) })
  return <>
    <p className="ops-explain">Ketersediaan menunjukkan berapa lama VM merespons selama dipantau. Cakupan menunjukkan berapa banyak waktu yang terpantau dalam periode ini.</p>
    <dl className="ops-stats">
      <div><dt>Ketersediaan ({range})</dt><dd data-missing={summary.availability === null}>{percent(summary.availability)}</dd></div>
      <div><dt>Cakupan ({range})</dt><dd>{percent(summary.coverage)}</dd></div>
    </dl>
    <section className="ops-plot">
      <h4>Status pemantauan selama {range} terakhir</h4>
      <div className="ops-line"><span>{dateLabel(timeline[0].at, zone)} – {dateLabel(timeline.at(-1)!.at + width, zone)}</span>
        <span>Per {duration(width)}</span></div>
      <div className="ops-bars" aria-hidden="true">
        {timeline.map(bucket => <div key={bucket.at} title={[dateLabel(bucket.at, zone), ...keys.filter(k => bucket[k]).map(k => `${states[k]}: ${duration(bucket[k])}`)].join('\n')}>
          {keys.map(key => <span key={key} data-state={key} style={{ flexGrow: bucket[key] }} />)}
        </div>)}
      </div>
      <div className="ops-ticks" aria-hidden="true">{[0, 1, 2, 3, 4].map(i => <span key={i}>{tick.format(timeline[0].at + i * timeline.length * width / 4)}</span>)}</div>
      <div className="ops-legend">{keys.map(key => <span key={key}><i data-state={key} />{states[key]}: {duration(summary[key])}</span>)}</div>
    </section>
    <DailyTrend day={day} zone={zone} />
    <details>
      <summary>Rincian per {duration(width)}</summary>
      <div className="ops-scroll" role="region" aria-labelledby={caption} tabIndex={0}>
        <table>
          <caption id={caption}>Durasi pemeriksaan VM ({zone})</caption>
          <thead><tr><th scope="col">Mulai</th>{keys.map(k => <th key={k} scope="col">{states[k]}</th>)}</tr></thead>
          <tbody>{timeline.map(bucket => <tr key={bucket.at}>
            <th scope="row">{dateLabel(bucket.at, zone)}</th>{keys.map(k => <td key={k}>{duration(bucket[k])}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </details>
    <h3>Insiden VM ({incidentCount})</h3>
    {!incidentCount && <p>Tidak ada kegagalan tercatat dalam rentang ini.</p>}
    {incidentCount > incidents.length && <p>Menampilkan {incidents.length} insiden terbaru.</p>}
    <ol>{incidents.map(i => <li key={i.start}>{dateLabel(i.start, zone)} · {i.end === i.start ? 'Pemeriksaan gagal' : `Gagal selama ${duration(i.end - i.start)}`} · {statuses[i.status]}</li>)}</ol>
  </>
}

export default function Operations({ data }: { data: Snapshot }) {
  const [report, setReport] = useState<OperationsReport>()
  const [failed, setFailed] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [selected, select] = useState('')
  const [period, setPeriod] = useState<'day' | 'week'>('day')
  const { servers, preferences: { timezone } } = data
  const targets = JSON.stringify(servers.map(s => [s.id, s.alias, s.paused]))
  useEffect(() => {
    const controller = new AbortController()
    let timer: number
    async function load() {
      try {
        const response = await fetch('/api/operations', { signal: controller.signal, cache: 'no-store' })
        if (!response.ok) throw new Error()
        const result = await response.json()
        if (!controller.signal.aborted) { setReport(result); setFailed(false) }
      } catch {
        if (!controller.signal.aborted) setFailed(true)
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(load, 60000)
      }
    }
    void load()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [targets, refresh])

  const target = servers.find(s => s.id === selected) ?? servers[0]
  const history = target && report?.servers[target.id]

  return <section className="operations">
    <div className="ops-line">
      <h2>Kesehatan panel</h2>
      <button className="btn" type="button" onClick={() => setRefresh(v => v + 1)}><RefreshCw size={15} aria-hidden />Perbarui laporan</button>
    </div>
    {failed ? <p role="status">Laporan tidak tersedia. Pilih Perbarui laporan untuk mencoba lagi.</p> : !report ? <p>Memuat laporan…</p> : <>
      {report.system && <SystemHealth system={report.system} zone={timezone} />}
      {target && <>
        <div className="ops-line ops-history">
          <h3><Activity size={18} aria-hidden />Riwayat VM</h3>
          <select aria-label="Server riwayat VM" value={target.id} onChange={event => select(event.target.value)}>
            {servers.map(server => <option key={server.id} value={server.id}>{server.label}</option>)}
          </select>
          <div className="ops-period">
            <button type="button" aria-pressed={period === 'day'} onClick={() => setPeriod('day')}>24 jam</button>
            <button type="button" aria-pressed={period === 'week'} onClick={() => setPeriod('week')}>7 hari</button>
          </div>
        </div>
        {history ? <Timeline summary={history[period]} day={history.day} zone={timezone} /> : <p>Riwayat belum tersedia.</p>}
      </>}
      <p>Laporan per {dateLabel(report.at, timezone)} ({timezone})</p>
    </>}
  </section>
}
