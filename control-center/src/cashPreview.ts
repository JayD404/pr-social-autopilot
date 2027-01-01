import {dayOf,shift,type Book} from '../shared/cash.ts'
import {useBalances} from './balancePreview.ts'

const empty:Book={withdrawals:[],costs:[]}

function examples(ids:string[],today:string):Book {
  if(!ids.length) return empty
  return {
    withdrawals:['0.23','0.37','2.05','0.24','6.27','0.61','0.12'].map((amount,i)=>({
      id:`sample-${i}`,example:true,date:shift(today,-[1,2,4,7,11,0,3][i]),amount,
      account:ids[[1,2,0,2,0,1,2][i]%ids.length],ref:`DEMO-${101+i}`,method:'USDT BEP20',suffix:`A00${i}`,
      status:i===5?'Pending':i===6?'Rejected':'Paid',
    })),
    costs:[{id:'sample-host',name:'Server contoh',category:'VPS',amount:'3.50',date:shift(today,-9),monthly:true,example:true}],
  }
}

// Keep preview data separate from stored records and the finance ledger.
export function useCash(zone:string) {
  const {rows,demo,now}=useBalances()
  const today=dayOf(now,zone)
  return {data:demo?examples(rows.map(r=>r.account.id),today):empty,today,sample:demo}
}
