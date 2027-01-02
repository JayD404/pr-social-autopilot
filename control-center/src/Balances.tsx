import { useRef, useState } from 'react'
import { ArrowDownToLine, ArrowUpRight, BadgeCheck, ChevronRight, Clock3, FlaskConical, ShieldAlert, Wallet, X } from 'lucide-react'
import { dollars, reading } from '../shared/balances.ts'
import { paidOnly, sum } from '../shared/cash.ts'
import { useCash } from './cashPreview.ts'
import { preferences, useBalances } from './balancePreview.ts'
import { dateLabel } from './api.ts'
import './balances.css'

type Row = ReturnType<typeof useBalances>['rows'][number]
const normalize = (value: string) => value.trim().replace(',', '.')
function Badge({row}: {row: Row}) {
  return <span className="balBadge" data-tone={row.ready ? 'mint' : row.issue || row.sample?.failed ? 'rose' : row.value === null ? 'amber' : 'muted'}>{row.label}</span>
}
import {useMember} from './member.ts'
import {authorize} from '../shared/access.ts'
function Stats() {
  const owner=useMember().role==='primary'
  const {rows,total,count,ready,settings} = useBalances()
  const limits = rows.some(r=>r.limit !== null)
  return <div className="balStats">
    <div><span><Wallet />Total saldo terpantau</span><strong>{dollars(total)}</strong><small>{count} dari {rows.length} akun dengan data terkini</small></div>
    <div><span><BadgeCheck />Siap WD</span><strong>{limits ? ready : '—'}</strong>{limits ? <small>Saldo mencapai batas</small> : owner?<a href="/settings">Atur threshold ↗</a>:<small>Belum diatur</small>}</div>
    <div><span><Clock3 />Perlu dicek</span><strong>{rows.length-count}</strong><small>Usang atau tidak terbaca · {settings.minutes*2} mnt</small></div>
    <div><span><ShieldAlert />Status bermasalah</span><strong>{rows.filter(r=>r.issue).length}</strong><small>Suspicious / Restricted</small></div>
  </div>
}
export function BalanceSummary({zone}:{zone:string}) {
  const member=useMember()
  const {demo,rows,count,total,ready} = useBalances()
  const cash=useCash(zone)
  const limits=rows.some(r=>r.limit!==null)
  const stale=rows.filter(r=>r.stale).length
  const tiles=[
    [Wallet,'Total saldo terpantau',dollars(total),`${count} dari ${rows.length} akun dengan data terkini`,'/saldo'],
    [ArrowDownToLine,'Total WD Paid',cash.sample?dollars(sum(paidOnly(cash.data.withdrawals))):'—','Semua periode','/withdrawals'],
    [BadgeCheck,'Siap WD',limits?ready:'—',limits?'Saldo mencapai batas':member.role==='primary'?'Atur threshold':'Belum diatur',limits||member.role!=='primary'?'/saldo':'/settings'],
    [Clock3,'Data usang',stale,'Akun dengan data lama','/saldo'],
  ] as const
  return <section className="balanceStrip">
    <div className="balHead"><h2>Saldo PR.SOCIAL</h2>{demo && <span className="balDemo">Simulasi lokal</span>}</div>
    <div className="summaryTiles">{tiles.filter(tile=>authorize(member,'GET',tile[4])).map(([Icon,title,value,note,href])=>
      <a key={title} href={href}>
        <span><Icon size={17}/>{title}<ArrowUpRight size={16}/></span>
        <strong>{value}</strong><small>{note}</small>
      </a>
    )}</div>
  </section>
}
export function AccountBalance({id}:{id:string}) {
  const {rows,demo} = useBalances()
  const row = rows.find(r=>r.account.id===id)
  return row && <a className="balInline cc-wide" href={`/saldo?account=${encodeURIComponent(id)}`}>
    Saldo {demo && '(simulasi)'} <strong>{dollars(row.last)}</strong><Badge row={row}/><ChevronRight size={15}/></a>
}

export function BalanceSettings() {
  const {settings, rows, save, demo, error} = useBalances()
  const [message,setMessage] = useState('')
  const [busy,setBusy] = useState(false)
  return <form className="panel cc-section cc-stack" onChange={()=>setMessage('')} onSubmit={async e=>{
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const usd = (name:string) => normalize(String(form.get(name) ?? ''))
    const result = preferences.safeParse({limit:usd('limit'), minutes:Number(form.get('minutes')), enabled:form.has('enabled'),
      overrides:Object.fromEntries(rows.map(({account:a})=>[a.id,usd(`limit:${a.id}`)]))})
    if (!result.success) return setMessage('Masukkan batas USD positif, maksimal 8 angka desimal, atau kosongkan.')
    setBusy(true)
    try { await save(result.data); setMessage(demo ? 'Pengaturan simulasi disimpan di browser ini.' : 'Pengaturan saldo disimpan.') }
    catch (err) { setMessage(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan saldo.') }
    finally { setBusy(false) }
  }}>
    <h2>Saldo &amp; Notifikasi</h2>
    <p className="cc-hint">{demo ? 'Simulasi lokal · Notifikasi hanya di dashboard. ' : 'Saldo dibaca dari file runner di VPS melalui SSH. '}Tanpa batas, tidak ada peringatan threshold. Data usang setelah dua interval.</p>
    <fieldset className="cc-grid" disabled={busy}>
      <label>Threshold global (USD)<input name="limit" inputMode="decimal" placeholder="Belum diatur" defaultValue={settings.limit}/></label>
      <label>Interval pemeriksaan<select name="minutes" defaultValue={settings.minutes}>{[15,30,60].map(m=><option key={m} value={m}>{m} menit</option>)}</select></label>
      {rows.map(({account:a})=><label key={a.id}>Batas {a.alias} (USD)<input name={`limit:${a.id}`} inputMode="decimal" defaultValue={settings.overrides[a.id]} placeholder="Ikuti global"/></label>)}
    </fieldset>
    <label className="balToggle"><input disabled={busy} type="checkbox" name="enabled" defaultChecked={settings.enabled}/>Aktifkan peringatan saldo</label>
    <div className="cc-actions"><button disabled={busy} className="btn primary">Simpan pengaturan saldo</button><span role="status">{error ? 'Penyimpanan browser tidak tersedia.' : message}</span></div>
  </form>
}

function Simulator({row}:{row:Row}) {
  const {simulate,settings} = useBalances()
  const [message,setMessage] = useState('')
  return <form className="balSim" onChange={()=>setMessage('')} onSubmit={e=>{
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const mode = form.get('mode')
    const failed = mode === 'failed'
    const at = Date.now() - (mode==='stale' ? (settings.minutes*2+1)*60000 : 0)
    const result = reading.safeParse({status:form.get('status'),failed,checkedAt:at,
      amount:mode==='missing' ? null : failed ? row.sample?.amount ?? null : normalize(String(form.get('amount'))),
      at:failed && row.sample ? row.sample.at : at})
    if (!result.success) return setMessage('Gunakan angka USD nonnegatif, maksimal 8 desimal.')
    simulate(row.account,result.data); setMessage('Simulasi diperbarui.')
  }}>
    <h3>Uji pembacaan saldo</h3>
    <label>Saldo contoh (USD)<input name="amount" inputMode="decimal" defaultValue={row.sample?.amount ?? ''}/></label>
    <label>Kondisi data<select name="mode" defaultValue={row.sample?.failed?'failed':row.stale?'stale':row.last===null?'missing':'fresh'}>
      <option value="fresh">Terkini</option><option value="stale">Data usang</option><option value="failed">Gagal membaca</option><option value="missing">Belum ada data</option>
    </select></label>
    <label>Status akun<select name="status" defaultValue={row.status}>{reading.shape.status.options.map(s=><option key={s}>{s}</option>)}</select></label>
    <button className="btn primary">Terapkan simulasi</button><small role="status">{message}</small>
  </form>
}

export default function Balances({zone,accountId}:{zone:string;accountId?:string}) {
  const owner=useMember().role==='primary'
  const {demo,rows,now,reset,error} = useBalances()
  const [server,setServer] = useState('')
  const [filter,setFilter] = useState('')
  const [selected,setSelected] = useState('')
  const drawer = useRef<HTMLDialogElement>(null)
  const detail = rows.find(r=>r.account.id===selected)
  const visible = rows.filter(r=>(!accountId || r.account.id===accountId) && (!server || r.account.serverId===server) &&
    (!filter || (filter==='check' ? r.value===null : filter==='problem' ? r.issue : r.label===filter)))
  function open(row:Row) { setSelected(row.account.id); drawer.current?.showModal() }
  return <div className="balPage">
    {demo ? <div className="balHead"><span className="balDemo"><FlaskConical size={15}/>Simulasi lokal</span>
      <span>Pilih akun untuk menguji saldo. Tidak terhubung ke VPS.</span>
      <button className="btn" onClick={()=>{if(confirm('Reset data contoh, pengaturan saldo, dan peringatan simulasi?')) reset()}}>Reset simulasi</button></div>
      : !rows.some(r=>r.sample) ? <p>Belum ada data saldo dari VPS. Pastikan runner sudah menulis file <code>balance-*.json</code>.</p> : null}

    {error && <p role="alert">Simulasi tidak dapat disimpan di browser ini.</p>}
    <Stats />
    <section className="panel balPanel">
      <div className="balHead"><h2 id="balance-title"><Wallet/>Saldo per akun <span>{visible.length}</span></h2>{accountId && <a href="/saldo">Semua akun</a>}
        <select aria-label="Filter server" value={server} onChange={e=>setServer(e.target.value)}><option value="">Semua server</option>
          {[...new Map(rows.map(r=>[r.account.serverId,r.server]))].map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>
        <select aria-label="Filter status saldo" value={filter} onChange={e=>setFilter(e.target.value)}><option value="">Semua status</option>
          <option value="check">Perlu dicek</option><option value="problem">Status bermasalah</option>
          {[...new Set(rows.map(r=>r.label))].map(label=><option key={label}>{label}</option>)}</select>
      </div>
      <table className="balTable" aria-labelledby="balance-title"><thead><tr>{['Akun','Server','Status akun','Saldo','Threshold','Status saldo','Terakhir dicek'].map(t=><th key={t} scope="col">{t}</th>)}</tr></thead>
        <tbody>{visible.map(r=><tr key={r.account.id} onClick={()=>open(r)}>
          <td><button aria-haspopup="dialog"><span aria-hidden className={`avatar tone${rows.indexOf(r)%3}`}>{r.account.alias.slice(0,2).toUpperCase()}</span>{r.account.alias}</button></td>
          <td data-label="Server">{r.server}</td><td data-label="Status akun"><span className={r.issue?'balRisk':'balState'}>{r.status}</span></td>
          <td data-label="Saldo"><strong className={r.value===null?'balOld':''}>{dollars(r.last)}</strong></td><td data-label="Threshold">{dollars(r.limit)}</td>
          <td data-label="Status saldo"><Badge row={r}/></td>
          <td data-label="Terakhir dicek">{r.sample && (r.last!==null || r.sample.failed) ? `${Math.max(0,Math.floor((now-(r.sample.checkedAt ?? r.sample.at))/60000))} mnt lalu` : '—'} <ChevronRight size={14}/></td>
        </tr>)}</tbody>
      </table>
      {!visible.length && <p className="blank">Tidak ada akun yang cocok.</p>}
      <small>Saldo usang atau gagal dibaca tidak masuk total. Siap WD hanya indikator, bukan jaminan penarikan.</small>
    </section>
    <dialog className="balDrawer" ref={drawer} aria-label="Detail saldo" onClose={()=>setSelected('')}>
      <form method="dialog"><button className="btn" aria-label="Tutup detail" autoFocus><X size={18}/></button></form>
      {detail && <><h1>{detail.account.alias}</h1><p>{detail.server} · {demo ? 'Simulasi lokal' : 'Saldo'}</p>
        <div className="balAmount">{dollars(detail.last)}</div><Badge row={detail}/>
        <dl>{[['Status akun',detail.status],['Threshold',dollars(detail.limit)],['Saldo terbaca',detail.sample && detail.last!==null ? dateLabel(detail.sample.at,zone) : '—'],
          ['Payout',demo ? 'USDT BEP20 · 0x1234…ABCD' : 'Belum ada data']].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <a href={`/logs?${new URLSearchParams({server:detail.account.serverId,account:detail.account.id,...(demo?{demo:'1'}:{})})}`}>Lihat log <ArrowUpRight size={15}/></a>
        {owner && demo && <Simulator key={detail.account.id} row={detail}/>}</>}
    </dialog>
  </div>
}
