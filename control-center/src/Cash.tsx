import {useRef,useState} from 'react'
import {ArrowDownToLine,CheckCircle2,Clock3,Download,Receipt,Search,TrendingUp,Wallet,X,XCircle} from 'lucide-react'
import {nextMonth,paidOnly,series,shift,sum,usd,withdrawal,type Cost,type WD,type Interval} from '../shared/cash.ts'
import {useBalances} from './balancePreview.ts'
import {useCash} from './cashPreview.ts'
import CashReport from './CashReport.tsx'
import './cash.css'

type Entry=WD|Cost
function download(rows:string[][],name:string){
  const csv=rows.map(row=>row.map(v=>`"${(/^[\s]*[=+@-]/.test(v)?"'":'')+v.replaceAll('"','""')}"`).join(',')).join('\r\n')
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}))
  link.download=name+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}
const statuses=withdrawal.shape.status.options
const mask=(r:WD)=>r.suffix?`••••${r.suffix}`:'—'
const recent=(a:Entry,b:Entry)=>b.date.localeCompare(a.date)
import {useMember} from './member.ts'
export default function Cash({zone,report}:{zone:string;report:boolean}) {
  const viewer=useMember().role==='viewer'
  const {rows,total}=useBalances()
  const {data,sample,today}=useCash(zone)
  const [from,setFrom]=useState(shift(today,-29)),[to,setTo]=useState(today)
  const [account,setAccount]=useState(''),[status,setStatus]=useState(''),[method,setMethod]=useState(''),[search,setSearch]=useState('')
  const [interval,setInterval]=useState<Interval>('day')
  const [wd,setWd]=useState<WD>()
  const dialog=useRef<HTMLDialogElement>(null)
  const alias=(id:string)=>rows.find(r=>r.account.id===id)?.account.alias ?? 'Akun diarsipkan'
  const valid=!!from&&!!to&&from<=to
  const inside=(r:Entry)=>valid&&r.date>=from&&r.date<=to
  const list=data.withdrawals.filter(r=>inside(r)&&(!account||r.account===account)&&(!method||method===r.method)&&(!status||r.status===status)&&r.ref.toLowerCase().includes(search.toLowerCase().trim())).sort(recent)
  const costs=data.costs.filter(inside).sort(recent)
  const paid=paidOnly(list),income=sum(paid),expenses=sum(costs),net=income-expenses
  const chart=series(paid,costs,interval)
  const stats=report ? [
    ['WD Paid',usd(income),ArrowDownToLine,`${paid.length} transaksi`],
    ['Saldo aktif',sample&&total!==null?usd(total):'—',Wallet,'Saat ini · di luar hasil kas'],
    ['Biaya operasional',costs.length?usd(expenses):'—',Receipt,`${costs.length} pembayaran tercatat`],
    ['Hasil kas',costs.length?usd(net):'—',TrendingUp,!costs.length?'Biaya belum tersedia':net<0?'Defisit tercatat':net>0?'Surplus tercatat':'Impas'],
  ] as const : [
    ['Total Paid',usd(income),CheckCircle2,`${paid.length} transaksi`],
    ['Pending',usd(sum(list.filter(r=>r.status==='Pending'))),Clock3,'Belum diterima'],
    ['Rejected',usd(sum(list.filter(r=>r.status==='Rejected'))),XCircle,'Tidak dihitung'],
    ['Total transaksi',String(list.length),Receipt,'Sesuai filter'],
  ] as const
  function open(row:WD){
    setWd(row)
    dialog.current?.showModal()
  }
  function exportData(){
    const source='Simulasi'
    if(report)download([['Periode','Paid USD','Biaya USD','Kas neto USD','Sumber'],...chart.map(c=>[c.date,usd(c.paid),costs.length?usd(c.cost):'',costs.length?usd(c.net):'',source])],`laporan-${source}-${from}-${to}`)
    else download([['Tanggal','Akun','Referensi','Metode','Tujuan','USD','Status','Sumber'],...list.map(r=>[r.date,alias(r.account),r.ref,r.method,mask(r),r.amount,r.status,source])],`wd-${source}-${from}-${to}`)
  }
  if(!sample) return <p className="blank">Sumber data belum terhubung.</p>
  return <div className="balPage cashPage">
    <div className="balHead"><span className="balDemo">Simulasi lokal</span>Data contoh · Belum tersinkron ke VPS</div>
    <div className="cashFilters">
      {!report&&<label>Akun<select value={account} onChange={e=>setAccount(e.target.value)}><option value="">Semua akun</option>{rows.map(({account:a})=><option key={a.id} value={a.id}>{a.alias}</option>)}</select></label>}
      <label>Mulai<input type="date" value={from} max={today} onChange={e=>setFrom(e.target.value)}/></label>
      <label>Sampai<input type="date" value={to} max={today} onChange={e=>setTo(e.target.value)}/></label>
      {report?<label>Interval<select value={interval} onChange={e=>setInterval(e.target.value as Interval)}><option value="day">Harian</option><option value="week">Mingguan</option><option value="month">Bulanan</option></select></label>:<>
        <label>Status<select value={status} onChange={e=>setStatus(e.target.value)}><option value="">Semua status</option>{statuses.map(s=><option key={s}>{s}</option>)}</select></label>
        <label>Metode<select value={method} onChange={e=>setMethod(e.target.value)}><option value="">Semua metode</option>{[...new Set(data.withdrawals.map(r=>r.method))].map(s=><option key={s}>{s}</option>)}</select></label>
      </>}
      {!viewer&&<button className="btn" onClick={exportData} disabled={!(report?chart.length:list.length)}><Download size={16}/>Ekspor CSV</button>}
    </div>
    {!valid?<p role="alert">Lengkapi tanggal dan pastikan tanggal mulai tidak melewati tanggal akhir.</p>:<>
      <div className="balStats">{stats.map(([title,value,Icon,caption])=><div key={title}><span><Icon/>{title}</span><strong className={report&&title==='Hasil kas'&&net<0?'cashLoss':''}>{value}</strong><small>{caption}</small></div>)}</div>
      {report?<>
        <CashReport chart={chart} paid={paid} weekly={interval==='week'} hasCosts={costs.length>0}/>
        {!viewer&&<section className="panel balPanel cashExpenses"><div className="balHead"><h2><Receipt/>Biaya operasional</h2><span>USD · {zone}</span></div>
          {costs.map(r=><div className="cashRow" key={r.id}><span>{r.name}<small>{r.category} · {r.date}</small></span>
            <small>{r.monthly?`Bulanan · berikutnya ${nextMonth(r.date)}`:'Sekali bayar'}</small><b>{usd(sum([r]))}</b></div>)}
          {!costs.length&&<p>Belum ada biaya tercatat untuk periode ini.</p>}
          <small>Biaya bulanan hanya dihitung saat pembayaran dicatat. Jadwal berikutnya bukan bukti pembayaran.</small>
        </section>}
      </>:<section className="panel balPanel"><div className="balHead"><h2 id="wd-title"><ArrowDownToLine/>Riwayat penarikan <span>{list.length}</span></h2><label className="cashSearch"><Search size={16}/><input type="search" aria-label="Cari referensi" placeholder="Cari referensi" value={search} onChange={e=>setSearch(e.target.value)}/></label></div>
        <table className="balTable cashTable" aria-labelledby="wd-title"><thead><tr>{['Tanggal','Akun','Referensi','Metode','Tujuan','Nominal','Status'].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{list.map(r=><tr key={r.id} onClick={()=>open(r)}><td><button aria-label={`Detail ${r.ref}`} aria-haspopup="dialog">{r.date}</button></td>
            <td data-label="Akun">{alias(r.account)}</td><td data-label="Referensi">{r.ref}</td><td data-label="Metode">{r.method}</td><td data-label="Tujuan">{mask(r)}</td>
            <td data-label="Nominal"><strong>{usd(sum([r]))}</strong></td><td data-label="Status"><span className="balBadge" data-tone={r.status==='Paid'?'mint':r.status==='Pending'?'amber':'rose'}>{r.status}</span></td></tr>)}</tbody>
        </table>
        {!list.length&&<p className="blank">Tidak ada penarikan untuk filter ini.</p>}
        <small>{list.length} transaksi · USD · {zone} · Klik baris untuk melihat detail.</small>
      </section>}
    </>}
    <dialog className="balDrawer" ref={dialog} aria-label="Detail withdrawal" onClose={()=>setWd(undefined)}>
      <form method="dialog"><button className="btn" autoFocus aria-label="Tutup"><X size={16}/></button></form>
      {wd&&<><h1>Detail withdrawal</h1><p>Simulasi lokal · {wd.date}</p>
        <div className="balAmount">{usd(sum([wd]))}</div>
        <dl>{[['Akun',alias(wd.account)],['Status',wd.status],['Referensi',wd.ref],['Metode',wd.method],['Tujuan',mask(wd)]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </>}
    </dialog>
  </div>
}
