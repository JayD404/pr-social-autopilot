import {CartesianGrid,Line,LineChart,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts'
import {series,sum,usd,type WD} from '../shared/cash.ts'
import {useBalances} from './balancePreview.ts'
import {ChartNoAxesCombined, Users} from 'lucide-react'

type Props={chart:ReturnType<typeof series>;paid:WD[];weekly:boolean;hasCosts:boolean}
export default function CashReport({chart,paid,weekly,hasCosts}:Props){
  const {rows}=useBalances()
  const total=sum(paid)
  const ids=new Set([...rows.map(r=>r.account.id),...paid.map(r=>r.account)])
  const lines=[['paid','WD Paid','#52edc5'],['cost','Biaya','#fbbf6a'],['cumulative','Akumulasi WD','#a78bfa']] as const
  const points=chart.map(r=>({date:r.date,paid:Number(r.paid)/1e8,cost:hasCosts?Number(r.cost)/1e8:null,cumulative:Number(r.cumulative)/1e8}))
  return <>
    <section className="panel balPanel">
      <div className="balHead"><h2><ChartNoAxesCombined/>Penarikan dan biaya</h2>{lines.map(([,name,color])=><span className="cashKey" key={name}><i style={{background:color}}/>{name}</span>)}</div>
      {points.length>0?<div className="cashPlot"><ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{right:18,top:10,bottom:4}}>
          <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 5"/>
          <XAxis dataKey="date" tickLine={false} minTickGap={25} stroke="var(--muted)"/>
          <YAxis tickLine={false} axisLine={false} stroke="var(--muted)" tickFormatter={v=>`$${v}`}/>
          <Tooltip contentStyle={{background:'#10191e',border:'1px solid #293a40',borderRadius:10}} formatter={v=>`$${v}`}/>
          {lines.map(([key,name,color])=><Line key={key} type="monotoneX" dataKey={key} name={name} stroke={color} strokeWidth={2} dot={points.length===1} activeDot={{r:4}} isAnimationActive={false}/>)}
        </LineChart>
      </ResponsiveContainer></div>:<p className="blank">Belum ada WD Paid atau biaya pada periode ini.</p>}
      <small>{weekly?'Pekan dimulai Senin. ':''}Hanya periode dengan catatan. Hasil kas = WD Paid − biaya tercatat. Ini bukan laba penghasilan: WD dapat berasal dari saldo periode sebelumnya.</small>
      <details className="cashDetail"><summary>Rincian per periode</summary>{chart.map(r=><div className="cashRow" key={r.date}><b>{r.date}</b><span>Paid {usd(r.paid)}</span><span>Biaya {hasCosts?usd(r.cost):'—'}</span><span>Neto {hasCosts?usd(r.net):'—'}</span></div>)}</details>
    </section>
    <section className="panel balPanel"><div className="balHead"><h2><Users/>Kontribusi akun</h2><a href="/withdrawals">Lihat withdrawal ↗</a></div>
      {[...ids].map((id,index)=>{
        const row=rows.find(r=>r.account.id===id)
        const records=paid.filter(r=>r.account===id)
        const value=sum(records)
        const share=total?Number(value*10000n/total)/100:null
        const name=row?.account.alias??'Akun diarsipkan'
        return <div className="cashRow cashShare" key={id}>
          <b><span aria-hidden className={`avatar tone${index%3}`}>{name.slice(0,2).toUpperCase()}</span>{name}</b>
          <span><small>Saldo terkini</small>{row?.value!=null?usd(row.value):'—'}</span>
          <span><small>{records.length} WD Paid</small>{usd(value)}</span>
          {share===null?<span>—</span>:<span className="cashRatio"><meter aria-label={`Kontribusi WD ${name}`} value={share} max={100}/> {share}%</span>}
        </div>
      })}
    </section>
  </>
}
