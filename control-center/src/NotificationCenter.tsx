import { useEffect, useState } from 'react'
import { notificationEvents, type NotificationSettings } from '../shared/notifications.ts'
import type { Snapshot } from '../shared/telemetry.ts'
import { mutate } from './api.ts'
import './notifications.css'

const base = '/api/notifications'
const labels = { server: 'Server', account: 'Akun', resource: 'Sumber daya', recovery: 'Pemulihan' }
type Config = {
  settings: NotificationSettings
  telegramAvailable: boolean
  publicKey: string | null
}

async function subscribe(publicKey: string) {
  if ((await Notification.requestPermission()) !== 'granted') {
    throw new Error('Izin notifikasi ditolak. Izinkan notifikasi di pengaturan browser.')
  }
  await navigator.serviceWorker.register('/push.js')
  const { pushManager } = await navigator.serviceWorker.ready
  const existing = await pushManager.getSubscription()
  const subscription =
    existing ??
    (await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey }))
  try {
    await mutate(`${base}/subscribe`, subscription.toJSON())
  } catch (error) {
    if (!existing) await subscription.unsubscribe()
    throw error
  }
}

async function unsubscribe() {
  const registration = await navigator.serviceWorker.getRegistration()
  const subscription = await registration?.pushManager.getSubscription()
  if (!subscription) return
  await mutate(`${base}/unsubscribe`, { endpoint: subscription.endpoint })
  await subscription.unsubscribe()
}

export function NotificationCenter({ data }: { data: Snapshot }) {
  const [config, setConfig] = useState<Config>()
  const [draft, setDraft] = useState<NotificationSettings>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const supported =
    'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  const denied = supported && Notification.permission === 'denied'

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch(base, { signal: controller.signal, cache: 'no-store' })
        if (!response.ok) throw new Error()
        const result: Config = await response.json()
        if (!controller.signal.aborted) setConfig(result)
      } catch {
        if (!controller.signal.aborted)
          setError('Pengaturan notifikasi gagal dimuat. Muat ulang halaman.')
      }
    }
    void load()
    return () => controller.abort()
  }, [])

  if (!config) return <p role={error ? 'alert' : 'status'}>{error || 'Memuat notifikasi…'}</p>
  const settings = draft ?? config.settings
  const pushIssue = !config.publicKey
    ? 'Web Push belum dikonfigurasi.'
    : !supported
      ? 'Browser ini tidak mendukung Web Push.'
      : denied
        ? 'Izin notifikasi ditolak. Periksa pengaturan browser.'
        : ''

  function edit(change: Partial<NotificationSettings>) {
    setDraft({ ...settings, ...change })
    setStatus('')
    setError('')
  }

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true)
    setError('')
    setStatus('')
    try {
      await action()
      setStatus(success)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Permintaan gagal. Coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel notificationOptions">
      <h2>Notifikasi</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void run(async () => {
            if (settings.push && !config.settings.push) {
              if (pushIssue || !config.publicKey) throw new Error(pushIssue)
              await subscribe(config.publicKey)
            }
            if (!settings.push && config.settings.push && supported) await unsubscribe()
            await mutate(`${base}/settings`, settings)
            setConfig({ ...config, settings })
            setDraft(undefined)
          }, 'Pengaturan notifikasi disimpan.')
        }}
      >
        <fieldset disabled={busy}>
          <legend>Kanal</legend>
          <small>Telegram dan Web Push hanya mengirim jenis kejadian, tanpa nama akun atau isi log. Saat mengaktifkan Web Push, browser akan meminta izin notifikasi.</small>
          <label>
            <input
              type="checkbox"
              checked={settings.telegram}
              disabled={!config.telegramAvailable && !settings.telegram}
              onChange={(e) => edit({ telegram: e.target.checked })}
            />
            Telegram
          </label>
          <label>
            <input
              type="checkbox"
              checked={settings.push}
              disabled={!!pushIssue && !settings.push}
              onChange={(e) => edit({ push: e.target.checked })}
            />
            Web Push
          </label>
          {!config.telegramAvailable && <small>Telegram belum dikonfigurasi.</small>}
          {pushIssue && <small>{pushIssue}</small>}
          {config.settings.push && settings.push && !pushIssue && (
            <button
              type="button"
              className="btn"
              onClick={() => run(() => subscribe(config.publicKey!), 'Browser terdaftar.')}
            >
              Daftarkan browser ini
            </button>
          )}
          {supported && config.settings.push && <button type="button" className="btn"
            onClick={() => run(unsubscribe, 'Browser ini tidak lagi menerima notifikasi.')}>Hapus browser ini</button>}
        </fieldset>
        <fieldset disabled={busy}>
          <legend>Peristiwa</legend>
          {notificationEvents.map((key) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={settings.events.includes(key)}
                onChange={(e) =>
                  edit({
                    events: e.target.checked
                      ? [...settings.events, key]
                      : settings.events.filter((item) => item !== key),
                  })
                }
              />
              {labels[key]}
            </label>
          ))}
        </fieldset>
        <fieldset disabled={busy}>
          <legend>Jam tenang · {data.preferences.timezone}</legend>
          <label>
            Mulai
            <input
              type="time"
              value={settings.quietStart}
              required={!!settings.quietEnd}
              onChange={(e) => edit({ quietStart: e.target.value })}
            />
          </label>
          <label>
            Selesai
            <input
              type="time"
              value={settings.quietEnd}
              required={!!settings.quietStart}
              onChange={(e) => edit({ quietEnd: e.target.value })}
            />
          </label>
          <button
            type="button"
            className="btn"
            disabled={!settings.quietStart && !settings.quietEnd}
            onClick={() => edit({ quietStart: '', quietEnd: '' })}
          >
            Kosongkan
          </button>
        </fieldset>
        <div className="notificationActions">
          <button className="btn" disabled={busy || !draft}>
            Simpan notifikasi
          </button>
          <button
            type="button"
            className="btn"
            disabled={
              busy ||
              !!draft ||
              !(
                (settings.telegram && config.telegramAvailable) ||
                (settings.push && config.publicKey)
              )
            }
            onClick={() => run(() => mutate(`${base}/test`, {}), 'Uji notifikasi diminta.')}
          >
            Uji notifikasi
          </button>
          <span role="status">{busy ? 'Memproses…' : status}</span>
        </div>
        {error && <p role="alert">{error}</p>}
      </form>
    </section>
  )
}
