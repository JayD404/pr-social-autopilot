import { useState } from 'react'
import { Activity, ArrowUpRight, Box, Server } from 'lucide-react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Snapshot } from '../shared/telemetry.ts'
import { dateLabel } from './api.ts'

const metrics = [['cpu', 'CPU', 'var(--green)'], ['ram', 'RAM', 'var(--blue)']] as const

export default function Telemetry({ data }: { data: Snapshot }) {
  const { servers, health, history, preferences } = data
  const [selected, setSelected] = useState(() => history.at(-1)?.serverId ?? '')
  const [minutes, setMinutes] = useState(60)
  const server = servers.find(s => s.id === selected) ?? servers[0]
  if (!server) return <div className="blank"><a href="/servers">Tambahkan server pertama</a></div>

  const live = (s: typeof server) => !s.paused && health[s.id]?.connected && !health[s.id].stale
  const end = health[server.id]?.lastSuccess ?? 0
  const start = end - minutes * 60000
  const points: { at: number; cpu: number | null; ram: number | null }[] = []
  let gaps = false
  for (const sample of history) {
    if (sample.serverId !== server.id || sample.at < start || sample.at > end) continue
    const prev = points.at(-1)
    if (prev && sample.at - prev.at > server.interval * 1500) {
      points.push({ at: (prev.at + sample.at) / 2, cpu: null, ram: null })
      gaps = true
    }
    points.push(sample)
  }
  const time = new Intl.DateTimeFormat('id-ID', {
    timeZone: preferences.timezone, hour: '2-digit', minute: '2-digit',
  })
  return <article className="panel scope">
      <header>
        <h2><Activity size={19}/> Performa server</h2>
        <div className="range" role="group" aria-label="Rentang grafik">
          {([ [15, '15 mnt'], [60, '1 jam'], [360, '6 jam'] ] as const).map(([n, label]) =>
            <button key={n} aria-pressed={n === minutes} onClick={() => setMinutes(n)}>{label}</button>)}
        </div>
      </header>
    <div className="branch" role="group" aria-label="Server pada grafik">
      {servers.map(s => {
        const h = health[s.id]
        return <button key={s.id} type="button" aria-pressed={server.id === s.id} onClick={() => setSelected(s.id)}>
            {s.kind === 'instabox' ? <Box size={15}/> : <Server size={15}/>}
            <strong>{s.label}</strong>
            <span className={live(s) ? 'online' : !s.paused && h?.connected === false ? 'offline' : ''}>
              {s.paused ? 'Dijeda' : h?.connected === false ? 'Terputus' : h?.stale ? 'Data lama' : live(s) ? 'Online' : 'Menunggu'}
            </span>
          </button>
      })}
    </div>
      <div className="readings">
        {metrics.map(([key, label, color]) => {
          const value = points.at(-1)?.[key]
          return <div key={key}><i style={{background:color}}/>{label}
            <strong key={value?.toFixed(1)}>{value == null ? '—' : `${value.toLocaleString('id-ID', {maximumFractionDigits:1})}%`}</strong>
          </div>
        })}
      </div>
      <div className="plot" key={`${server.id}:${minutes}`}>
        {points.length ? <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <AreaChart data={points} title={`Riwayat CPU dan RAM ${server.label}`} margin={{right:8,top:8}}>
            <defs>{metrics.map(([key,,color]) => <linearGradient key={key} id={`fill-${key}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.4}/><stop offset="100%" stopColor={color} stopOpacity={0.01}/>
            </linearGradient>)}</defs>
            <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 5"/>
            <XAxis dataKey="at" type="number" domain={[start,end]} tickFormatter={time.format} minTickGap={30} stroke="var(--muted)" axisLine={false} tickLine={false} tickMargin={9}/>
            <YAxis width={38} unit="%" domain={[0,100]} stroke="var(--muted)" axisLine={false} tickLine={false}/>
            <Tooltip labelFormatter={t=>dateLabel(Number(t),preferences.timezone)} formatter={v=>Number(v).toLocaleString('id-ID',{maximumFractionDigits:2})+'%'} contentStyle={{background:'var(--panel)',border:'1px solid var(--line)',borderRadius:8}}/>
            {metrics.map(([key,label,color]) => <Area key={key} name={label} dataKey={key}
              type="basis" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
              fill={`url(#fill-${key})`} dot={false} activeDot={{ r: 4, fill: color, stroke: 'var(--panel)', strokeWidth: 2 }}
              isAnimationActive={false} connectNulls={false}/>)}
          </AreaChart>
        </ResponsiveContainer> : <div className="blank">Belum ada sampel CPU atau RAM. Atur koneksi server untuk mulai memantau.</div>}
      </div>
      <footer><span>{end ? `${live(server) ? 'Sampel' : 'Arsip'} ${dateLabel(end, preferences.timezone)}` : 'Menunggu sampel'}{gaps && ' · Ada celah data'}</span>
        <a href={`/activity?server=${encodeURIComponent(server.id)}`}>Detail <ArrowUpRight size={14}/></a>
      </footer>
    </article>
}
