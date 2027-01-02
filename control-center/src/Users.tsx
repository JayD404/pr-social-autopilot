import { useEffect, useState } from 'react'
import { History, ShieldCheck, UserRound } from 'lucide-react'
import type { Directory } from '../shared/access.ts'
import { dateLabel, mutate } from './api.ts'

const stamp=(at?:number|null)=>at ? `${dateLabel(at,'Asia/Makassar')} WITA` : 'Belum tercatat'
type User=Directory['users'][number]

async function directory(signal?:AbortSignal):Promise<Directory>{
  const res=await fetch('/api/users',{signal})
  if(!res.ok)throw Error()
  return res.json()
}

export default function Users(){
  const [data,setData]=useState<Directory>()
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  useEffect(()=>{
    const controller=new AbortController()
    void directory(controller.signal).then(setData).catch(()=>{
      if(!controller.signal.aborted)setMessage('Daftar pengguna tidak tersedia. Muat ulang halaman.')
    })
    return ()=>controller.abort()
  },[])

  async function toggle(user:User){
    if(busy || user.role==='primary')return
    setBusy(true)
    setMessage('')
    try {
      await mutate('/api/users',{id:user.id,blocked:!user.blocked})
      setData(await directory())
      setMessage(`${user.email} ${user.blocked?'bisa melihat monitoring lagi':'diblokir'}.`)
    }catch{setMessage('Status akses belum bisa dipastikan. Muat ulang halaman untuk memeriksa.')}
    finally{setBusy(false)}
  }
  return <div className="directory">
    <section className="panel">
      <h1><ShieldCheck aria-hidden/>Pengguna</h1>
      <p>Hanya Primary yang bisa mengelola panel. Viewer hanya bisa melihat monitoring.</p>
      <p role="status">{message}</p>
      {!data&&!message&&<p>Memuat pengguna…</p>}
      <ul>{data?.users.map(user=>{
        const primary=user.role==='primary'
        const action=user.blocked?'Buka blokir':'Blokir'
        return <li key={user.id} className="person">
          {user.avatar && /^https:\/\/img\.clerk\.com\//.test(user.avatar)
            ? <img src={user.avatar} alt="" width="38" height="38" loading="lazy" referrerPolicy="no-referrer"/>
            : <UserRound aria-hidden/>}
          <div><strong>{user.name || user.email}</strong>
            {user.name&&<p>{user.email}</p>}
            <span className={user.blocked?'blocked':'activeMember'}>{primary?'Primary':'Viewer'} · {user.blocked?'Diblokir':'Aktif'}</span>
          </div>
          <div><p>Bergabung · {stamp(user.joined)}</p><p>Login terakhir · {stamp(user.lastLogin)}</p></div>
          {!primary&&<button className="btn" type="button" aria-disabled={busy} aria-label={`${action} ${user.email}`} onClick={()=>void toggle(user)}>{action}</button>}
        </li>
      })}</ul>
    </section>
    <section className="panel"><h2><History aria-hidden/>Riwayat akses</h2>
      {data&&!data.audit.length&&<p>Belum ada perubahan akses.</p>}
      <ol>{data?.audit.map((entry,i)=><li key={i}><strong>{entry.action} · {entry.target}</strong>
        <p>{entry.result} · {stamp(entry.at)} · {entry.actor===data.users.find(u=>u.role==='primary')?.id?'Primary':entry.actor}</p>
      </li>)}</ol>
    </section>
  </div>
}
