import { useEffect, useState } from 'react'
import type { Snapshot } from '../shared/telemetry.ts'
import {useMember} from './member.ts'

let csrf = ''
export async function mutate<T = unknown>(
  path: string,
  body: unknown,
  method: 'POST' | 'DELETE' = 'POST',
): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
    body: method === 'DELETE' ? undefined : JSON.stringify(body),
  })
  const result = response.status === 204 ? undefined : await response.json()
  if (!response.ok) throw new Error(result?.message || 'Perubahan gagal. Periksa koneksi lokal.')
  return result as T
}

export function useSnapshot() {
  const member=useMember()
  const [data, setData] = useState<Snapshot | null>(null)
  const [connected, setConnected] = useState(false)
  useEffect(() => {
    let stream: EventSource | undefined, retry: number | undefined
    const controller = new AbortController()
    const clear=()=>{
      csrf=''
      setConnected(false)
      setData(null)
    }
    function disconnected(){
      stream?.close()
      if(controller.signal.aborted)return
      clear()
      clearTimeout(retry)
      retry=window.setTimeout(connect,3000)
    }
    const connect = async () => {
      const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(8000)])
      try {
        if(stream){
          const me=await fetch('/api/me',{signal})
          if(!me.ok||JSON.stringify(await me.json())!==JSON.stringify(member)){
            if(!controller.signal.aborted){clear();location.reload()}
            return
          }
        }
        const response = await fetch('/api/snapshot', {signal})
        if(response.status===401||response.status===403){clear();location.reload();return}
        if (!response.ok) throw new Error()
        const snapshot = await response.json()
        if (controller.signal.aborted) return
        csrf = snapshot.csrf ?? ''
        setData(snapshot)
        stream = new EventSource('/api/events')
        stream.addEventListener('finance', () => window.dispatchEvent(new Event('finance-change')))
        stream.onmessage = (event) => {
          const next = JSON.parse(event.data)
          if (next.csrf) csrf = next.csrf
          setData(next)
          setConnected(true)
        }
        stream.addEventListener('renew',()=>{
          stream?.close()
          if(!controller.signal.aborted)void connect()
        })
        stream.onerror=disconnected
      } catch {
        disconnected()
      }
    }
    void connect()
    window.addEventListener('offline',disconnected)
    return () => {
      window.removeEventListener('offline',disconnected)
      csrf=''
      controller.abort()
      stream?.close()
      clearTimeout(retry)
    }
  }, [member])
  return { data, connected }
}

export function dateLabel(time: number | null | undefined, timezone: string) {
  if (!time) return '—'
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: timezone,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(time)
}
