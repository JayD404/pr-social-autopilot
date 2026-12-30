import { Bell, Check, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import type { Alert, Snapshot } from '../shared/telemetry.ts'
import { dateLabel, mutate } from './api.ts'

export function alertLink(alert: Alert) {
  return (
    '#logs?' +
    new URLSearchParams({
      server: alert.serverId,
      ...(alert.accountId ? { account: alert.accountId } : {}),
    })
  )
}
export default function Alerts({ data }: { data: Snapshot }) {
  const [error, setError] = useState('')
  return (
    <section className="panel">
      {error && <p role="alert">{error}</p>}
      {!data.alerts.length && (
        <div className="blank">
          <Bell />
          Belum ada peringatan. <a href="#servers">Periksa pemantauan server</a>
        </div>
      )}
      {[...data.alerts]
        .sort((a, b) => b.at - a.at)
        .map((a) => (
          <div className="alertRow" key={a.id}>
            <a href={alertLink(a)}>
              <small>
                {data.servers.find((s) => s.id === a.serverId)?.label} ·{' '}
                {dateLabel(a.at, data.preferences.timezone)}
              </small>
              {a.message} <ChevronRight size={14} />
            </a>
            {a.read ? (
              <small>Dibaca</small>
            ) : (
              <button
                className="btn"
                onClick={() => {
                  setError('')
                  void mutate('/api/alerts/ack', { id: a.id }).catch((e) => setError(e.message))
                }}
              >
                <Check size={15} />
                Tandai dibaca
              </button>
            )}
          </div>
        ))}
    </section>
  )
}
