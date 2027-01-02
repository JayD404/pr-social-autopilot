import { createHash } from 'node:crypto'
import type { LogEvent, Sample, Snapshot } from '../shared/telemetry.ts'

const messages:Record<LogEvent['type'],string>={
  review:'Ulasan diproses',wait:'Menunggu aktivitas berikutnya',warning:'Peringatan proses',
  restart:'Proses dimulai ulang',activity:'Aktivitas tercatat',error:'Kesalahan proses',other:'Peristiwa lain',
}
const operational=new Set(['Koneksi server pulih','Koneksi SSH terputus','Proses pulih','Proses berhenti',
  'Runner dimulai ulang berulang kali','Belum ada aktivitas baru'])
function safeAlert(message:string){
  if(operational.has(message))return message
  const metric=/^(CPU|RAM|DISK|SWAP) (mencapai|pulih di bawah) ambang [\d.]+%$/.exec(message)
  if(metric)return `${metric[1]} ${metric[2]==='mencapai'?'mencapai ambang':'pulih'}`
  return null
}

export function viewerServers(s:Snapshot){
  return new Map(s.servers.map(({id},i)=>[id,`vm-${i+1}`]))
}

// Never spread provider objects into public responses. Use the same projection for SSE and HTTP.
export function monitoring(s:Snapshot){
  const vm=viewerServers(s)
  const account=new Map(s.accounts.map(({id},i)=>[id,`account-${i+1}`]))
  function sample({serverId,at,cpu,ram,disk,uptime,reviews,memory}:Sample){
    return {serverId:vm.get(serverId),at,cpu,ram,disk,uptime,
      memory:memory && {total:memory.total,used:memory.used,swapTotal:memory.swapTotal,swapUsed:memory.swapUsed},
      reviews:Object.fromEntries(Object.entries(reviews).filter(([key])=>account.has(key)).map(([key,n])=>[account.get(key),n]))}
  }
  const health=Object.fromEntries([...vm].flatMap(([key,id])=>{
    const h=s.health[key]
    if(!h)return []
    return [[id,{connected:h.connected,stale:h.stale,lastSuccess:h.lastSuccess,retryAt:h.retryAt,
      recovery:h.recovery,sample:h.sample && sample(h.sample)}]]
  }))
  const processes=Object.fromEntries([...account].flatMap(([key,id])=>{
    const p=s.processes[key]
    if(!p)return []
    return [[id,{running:p.running,lastActivity:p.lastActivity,events:p.events.map((e,i)=>{
      const type=Object.hasOwn(messages,e.type)?e.type:'other'
      return {id:`${id}-${e.at}-${i}`,at:e.at,type,message:messages[type],waitSeconds:e.waitSeconds,
        level:e.level==='error'||e.level==='warn'?e.level:'info'}
    })}]]
  }))
  return {
    servers:s.servers.map(({id,kind,interval,paused},i)=>({id:vm.get(id),label:`Server ${i+1}`,kind,interval,paused})),
    accounts:s.accounts.map(({id,alias,serverId},i)=>({id:account.get(id),serverId:vm.get(serverId),
      alias:/^[\p{L}\p{N} _-]{1,50}$/u.test(alias)?alias:`Akun ${i+1}`})),
    preferences:{timezone:'Asia/Makassar'},schedulerAt:s.schedulerAt,health,processes,
    history:s.history.filter(h=>vm.has(h.serverId)).map(sample),
    alerts:s.alerts.flatMap(({id,at,message,serverId,accountId,read})=>{
      const label=safeAlert(message)
      if(!label || !vm.has(serverId))return []
      const publicId=createHash('sha256').update(id).digest('hex').slice(0,24)
      return [{id:publicId,at,message:label,serverId:vm.get(serverId),accountId:accountId && account.get(accountId),read}]
    }),
  }
}
