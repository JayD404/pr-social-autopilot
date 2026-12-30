import { useEffect, useState } from 'react'
import type { Snapshot } from '../shared/telemetry.ts'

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
  const [data, setData] = useState<Snapshot | null>(null)
  const [connected, setConnected] = useState(false)
  useEffect(() => {
    let stream: EventSource | undefined, retry: number | undefined
    const controller = new AbortController()
    const connect = async () => {
      try {
        const response = await fetch('/api/snapshot', { signal: controller.signal })
        if (!response.ok) throw new Error()
        const snapshot = await response.json()
        if (controller.signal.aborted) return
        csrf = snapshot.csrf
        setData(snapshot)
        stream = new EventSource('/api/events')
        stream.addEventListener('finance', () => window.dispatchEvent(new Event('finance-change')))
        stream.onmessage = (event) => {
          const next = JSON.parse(event.data)
          if (next.csrf) csrf = next.csrf
          setData(next)
          setConnected(true)
        }
        stream.onerror = () => {
          stream?.close()
          setConnected(false)
          retry = window.setTimeout(connect, 3000)
        }
      } catch {
        if (!controller.signal.aborted) retry = window.setTimeout(connect, 3000)
      }
    }
    void connect()
    return () => {
      controller.abort()
      stream?.close()
      clearTimeout(retry)
    }
  }, [])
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
