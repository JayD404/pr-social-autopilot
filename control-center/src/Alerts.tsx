import { Bell, Check, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import type { Alert, Snapshot } from '../shared/telemetry.ts'
import { dateLabel, mutate } from './api.ts'
import { NotificationCenter } from './NotificationCenter.tsx'
import { useBalances } from './balancePreview.ts'

function severity(alert: Alert & { severity?: string }) {
  if (alert.severity === 'recovery' || /pulih|kembali normal|recovered/i.test(alert.message)) return 'Pulih'
  if (alert.severity === 'critical' || /\b(terputus|berhenti|offline|gagal)\b/i.test(alert.message))
    return 'Kritis'
  return alert.severity === 'info' ? 'Info' : 'Peringatan'
}

export function alertLink(alert: Alert) {
  if (/^Saldo /.test(alert.message)) {
    return '/saldo' + (alert.accountId ? '?' + new URLSearchParams({ account: alert.accountId }) : '')
  }
  return (
    '/logs?' +
    new URLSearchParams({
      server: alert.serverId,
      ...(alert.accountId ? { account: alert.accountId } : {}),
    })
  )
}
import {useMember} from './member.ts'
export default function Alerts({ data }: { data: Snapshot }) {
  const {role}=useMember()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const balances = useBalances()
  const alerts = [...balances.alerts, ...data.alerts]
  const unread = alerts.filter((alert) => !alert.read).length
  async function markRead(id?: string) {
    setPending(true)
    setError('')
    try {
      if (id?.startsWith('demo:')) balances.ack(id)
      else if (id) await mutate('/api/alerts/ack', { id })
      else {
        if (data.alerts.some(a=>!a.read)) await mutate('/api/notifications/read-all', {})
        balances.ack()
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Status baca gagal diperbarui.')
    } finally {
      setPending(false)
    }
  }
  return (
    <div className="notificationPage">
      {role==='primary'&&<NotificationCenter data={data} />}
      <section className="panel alertCard">
        <div className="notificationHead">
          <h2>
            Riwayat <small>{unread} belum dibaca</small>
          </h2>
          {role!=='viewer'&&<button className="btn" disabled={!unread || pending} onClick={() => markRead()}>
            Tandai semua dibaca
          </button>}
        </div>
        {error && <p role="alert">{error}</p>}
        {!alerts.length && (
          <div className="blank">
            <Bell />
            Belum ada peringatan. <a href="/servers">Periksa pemantauan server</a>
          </div>
        )}
        {alerts
          .toSorted((a, b) => b.at - a.at)
          .map((a) => (
            <div className="alertRow" data-unread={!a.read} key={a.id}>
              <a href={a.id.startsWith('demo:') ? `/saldo?account=${encodeURIComponent(a.accountId ?? '')}` : alertLink(a)}>
                <small>
                  <strong data-severity={severity(a)}>{severity(a)}</strong>{' '}
                  {data.servers.find((s) => s.id === a.serverId)?.label ?? a.serverId} ·{' '}
                  {dateLabel(a.at, data.preferences.timezone)}
                </small>
                {a.message} <ChevronRight size={14} />
              </a>
              {a.read ? (
                <small>Dibaca</small>
              ) : role==='viewer'?<small>Belum dibaca</small>:(
                <button className="btn" disabled={pending} onClick={() => markRead(a.id)}>
                  <Check size={15} />
                  Tandai dibaca
                </button>
              )}
            </div>
          ))}
      </section>
    </div>
  )
}
