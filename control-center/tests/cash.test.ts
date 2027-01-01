import {it,expect} from 'vitest'
import {withdrawal,cost,duplicate,series,usd,nextMonth,dayOf,periodProfit} from '../shared/cash.ts'
const wd = withdrawal.parse({id:'a',account:'x',example:true,date:'2026-12-31',ref:'WD1',method:'USDT',suffix:'ABCD',status:'Paid',amount:'0.12345678'})
it('rejects invalid dates, zero USD, long destinations and duplicate references',()=>{
  for(const patch of [{date:'2026-02-30'},{amount:'0'},{suffix:'123456'}]) expect(withdrawal.safeParse({...wd,...patch}).success).toBe(false)
  expect(duplicate([wd],{...wd,id:'b',ref:'wd1'})).toBe(true)
  expect(duplicate([wd],wd)).toBe(false)
})
it('counts only paid transactions and confirmed expenses once, grouping by Monday',()=>{
  const expense=cost.parse({id:'b',date:'2027-01-01',name:'Host',category:'VPS',amount:'1',monthly:true,example:true})
  const rows=series([wd,{...wd,status:'Pending'},{...wd,status:'Rejected'}],[expense],'week')
  expect(rows).toHaveLength(1)
  expect(rows[0].date).toBe('2026-12-28')
  expect(usd(rows[0].net)).toBe('−$0.87654322')
  expect(usd(rows[0].cumulative)).toBe('$0.12345678')
  expect(periodProfit('2',[expense],false)).toBeNull()
  expect(periodProfit('',[expense],true)).toBeNull()
  expect(periodProfit('0',[expense],true)).toBe(-100000000n)
  expect(periodProfit('1,5',[expense],true)).toBe(50000000n)
})
it('respects local dates and month-end billing',()=>{
  expect(dayOf(Date.parse('2026-12-31T18:00Z'),'Asia/Jakarta')).toBe('2027-01-01')
  expect(nextMonth('2027-01-31')).toBe('2027-02-28')
})
