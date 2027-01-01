import { z } from 'zod'
import { amount, dollars, units } from './balances.ts'

const positive = amount.refine(v => amount.safeParse(v).success && units(v) > 0n)
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => {
  const parsed = new Date(v)
  return !Number.isNaN(+parsed) && parsed.toISOString().slice(0,10) === v
})
const base = {id:z.string().min(1), date, amount:positive, example:z.boolean()}
export const withdrawal = z.object({ ...base, account:z.string().min(1),
  ref:z.string().trim().regex(/^[\w.-]{1,40}$/), method:z.string().trim().min(1).max(28),
  suffix:z.string().regex(/^[a-zA-Z0-9]{0,4}$/), status:z.enum(['Paid','Pending','Rejected']),
})
export const cost = z.object({...base, category:z.enum(['VPS','Cloud VM','Domain','Infrastruktur','Lainnya']),
  name:z.string().trim().min(1).max(60), monthly:z.boolean()})
export const book = z.object({withdrawals:z.array(withdrawal), costs:z.array(cost)})
export type Book = z.infer<typeof book>
export type WD = z.infer<typeof withdrawal>
export type Cost = z.infer<typeof cost>
export type Interval = 'day'|'week'|'month'
export const sum = (rows: {amount:string}[]) => rows.reduce((n,r)=>n+units(r.amount),0n)
export const usd = (n:bigint) => n < 0n ? `−${dollars(-n)}` : dollars(n)
export const paidOnly = (rows:WD[]) => rows.filter(r=>r.status==='Paid')
export function periodProfit(revenue:string, costs:Cost[], complete:boolean) {
  const parsed=amount.safeParse(revenue.trim().replace(',','.'))
  if(!complete || !parsed.success) return null
  return units(parsed.data)-sum(costs)
}
export const duplicate = (rows:WD[], row:WD) => rows.some(r=> r.id!==row.id && r.account===row.account && r.ref.toLowerCase()===row.ref.toLowerCase())
export function dayOf(time:number, zone:string) {
  return new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(time)
}
export function shift(iso:string, days:number) {
  return new Date(Date.parse(iso)+days*86400000).toISOString().slice(0,10)
}
export function nextMonth(iso:string) {
  const d = new Date(iso)
  const last = new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+2,0))
  last.setUTCDate(Math.min(last.getUTCDate(),d.getUTCDate()))
  return last.toISOString().slice(0,10)
}
export function series(paid:WD[], costs:Cost[], interval:Interval) {
  const groups = new Map<string,{paid:bigint;cost:bigint}>()
  function add(row:WD|Cost, kind:'paid'|'cost') {
    const key = interval==='month' ? row.date.slice(0,7) : interval==='day' ? row.date : shift(row.date,-((new Date(row.date).getUTCDay()+6)%7))
    const group = groups.get(key) ?? {paid:0n,cost:0n}
    group[kind]+=units(row.amount)
    groups.set(key,group)
  }
  for(const row of paidOnly(paid)) add(row,'paid')
  for(const row of costs) add(row,'cost')
  let cumulative = 0n
  return [...groups.keys()].sort().map(date=>{
    const group=groups.get(date)!
    cumulative+=group.paid
    return {date,...group,cumulative,net:group.paid-group.cost}
  })
}
