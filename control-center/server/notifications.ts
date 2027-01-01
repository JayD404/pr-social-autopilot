import { Router, type ErrorRequestHandler } from 'express'
import { sendNotification, type PushSubscription } from 'web-push'
import { z } from 'zod'
import { notificationEvents, type NotificationSettings } from '../shared/notifications.ts'
import type { Alert, Monitor } from '../shared/telemetry.ts'
import type { Store } from './store.ts'

const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$|^$/)
const settingsSchema = z.strictObject({
  telegram: z.boolean(), push: z.boolean(), quietStart: time, quietEnd: time,
  events: z.array(z.enum(notificationEvents)).max(notificationEvents.length),
}).refine(s => !!s.quietStart === !!s.quietEnd && new Set(s.events).size === s.events.length)
const defaults: NotificationSettings = {
  telegram: false, push: false, quietStart: '', quietEnd: '', events: [...notificationEvents],
}

const endpoint = z.string().max(2048).refine(value => {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  return url.protocol === 'https:' && !url.port && !url.username && !url.password && !url.hash &&
    url.href === value && url.pathname !== '/' && (
      ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'].includes(url.hostname) ||
      url.hostname.endsWith('.notify.windows.com')
    )
})
const subscriptionSchema = z.strictObject({
  endpoint, expirationTime: z.number().nullable().optional(),
  keys: z.strictObject({ auth: z.string().regex(/^[\w-]{22}$/), p256dh: z.string().regex(/^[\w-]{87}$/) }),
})

// Compare HH:mm in the configured panel timezone. Equal boundaries disable quiet hours.
export function quiet(start: string, end: string, now: string) {
  return start <= end ? now >= start && now < end : now >= start || now < end
}

type Event = typeof notificationEvents[number]
const messages = {
  server: 'Periksa koneksi server.', account: 'Periksa status akun.', resource: 'Periksa penggunaan sumber daya.',
  recovery: 'Kondisi pemantauan pulih.', test: 'Uji notifikasi berhasil.',
}

function category(alert: Alert): Event {
  if (/pulih|kembali normal|recovered/i.test(alert.message)) return 'recovery'
  if (alert.accountId) return 'account'
  return /\b(cpu|ram|disk|swap|ambang)\b/i.test(alert.message) ? 'resource' : 'server'
}

const timeout = 8000
function transports(enabled: boolean) {
  const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chat, VAPID_PUBLIC_KEY: publicKey,
    VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = process.env
  return {
    telegram: enabled && token && chat ? async (text: string) => {
      const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error',
        signal: AbortSignal.timeout(timeout), body: JSON.stringify({ chat_id: chat, text }),
      })
      if (!response.ok || (await response.json()).ok !== true) throw Object.assign(new Error(), { statusCode: response.status })
    } : null,
    publicKey: enabled && publicKey && privateKey && subject ? publicKey : null,
    push: enabled && publicKey && privateKey && subject ? async (sub: PushSubscription, body: string) => {
      // web-push uses https.request and rejects non-2xx responses without following redirects.
      await sendNotification(sub, JSON.stringify({ title: 'Control Center', body }), {
        timeout, TTL: 300, vapidDetails: { subject, publicKey, privateKey },
      })
    } : null,
  }
}

export function notificationRouter(store: Store, monitor: Monitor, enabled: boolean, channels = transports(enabled)) {
  const router = Router()
  const { db } = store
  const delivery = enabled ? channels : transports(false)
  db.exec(`
    CREATE TABLE IF NOT EXISTS notification_settings (id INTEGER PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notification_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, endpoint TEXT UNIQUE, value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notification_seen (incident TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS notification_outbox (
      incident TEXT, target INTEGER, event TEXT, attempts INTEGER, due INTEGER, PRIMARY KEY(incident,target)
    );
  `)
  const saved = db.prepare('SELECT value FROM notification_settings WHERE id=1').get()
  let settings = saved ? settingsSchema.parse(JSON.parse(String(saved.value))) : defaults
  const status = () => ({ settings, telegramAvailable: !!delivery.telegram, publicKey: delivery.publicKey })
  function muted() {
    if (!settings.quietStart) return false
    const clock = new Intl.DateTimeFormat('en-GB', {
      timeZone: store.inventory().preferences.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    })
    return quiet(settings.quietStart, settings.quietEnd, clock.format(Date.now()))
  }
  // Target 0 is Telegram; each other target is a distinct browser registration.
  function targets(channel?: string) {
    const ids: number[] = []
    if (channel !== 'push' && settings.telegram && delivery.telegram) ids.push(0)
    if (channel !== 'telegram' && settings.push && delivery.push) {
      for (const row of db.prepare('SELECT id FROM notification_subscriptions').all()) ids.push(Number(row.id))
    }
    return ids
  }

  async function send(target: number, event: Event | 'test') {
    try {
      if (target === 0) {
        if (!settings.telegram || !delivery.telegram) return 'skipped'
        await delivery.telegram(`Control Center: ${messages[event]}`)
      } else {
        if (!settings.push || !delivery.push) return 'skipped'
        const row = db.prepare('SELECT value FROM notification_subscriptions WHERE id=?').get(target)
        if (!row) return 'skipped'
        const sub = subscriptionSchema.parse(JSON.parse(String(row.value)))
        if (sub.expirationTime != null && sub.expirationTime <= Date.now()) {
          db.prepare('DELETE FROM notification_subscriptions WHERE id=?').run(target)
          return 'skipped'
        }
        await delivery.push(sub, messages[event])
      }
      return 'sent'
    } catch (error) {
      const code = Number((error as { statusCode?: number } | null)?.statusCode)
      if (target && (code === 404 || code === 410) && db.isOpen) {
        db.prepare('DELETE FROM notification_subscriptions WHERE id=?').run(target)
      }
      // An ambiguous network failure may already have delivered the notification.
      return code === 429 || code >= 500 ? 'retry' : 'failed'
    }
  }

  const remember = db.prepare('INSERT OR IGNORE INTO notification_seen VALUES (?)')
  const enqueue = db.prepare('INSERT OR IGNORE INTO notification_outbox VALUES (?,?,?,?,?)')
  const claim = db.prepare('DELETE FROM notification_outbox WHERE incident=? AND target=? AND due<=?')
  let timer: NodeJS.Timeout | undefined
  function flush() {
    clearTimeout(timer)
    if (!enabled || !db.isOpen) return
    const now = Date.now()
    for (const row of db.prepare('SELECT * FROM notification_outbox WHERE due<=?').all(now)) {
      const { incident, target, event } = row
      // Claim before I/O: a crash after provider acceptance must not resend on startup.
      if (!claim.run(incident, target, now).changes || muted() || !settings.events.includes(String(event))) continue
      void send(Number(target), event as Event).then(result => {
        const attempts = Number(row.attempts)
        if (result !== 'retry' || attempts >= 2 || !db.isOpen) return
        enqueue.run(incident, target, event, attempts + 1, Date.now() + 30_000 * (attempts + 1))
        flush()
      })
    }
    const due = db.prepare('SELECT MIN(due) AS due FROM notification_outbox').get()?.due
    if (due != null) timer = setTimeout(flush, Math.max(0, Number(due) - Date.now())).unref()
  }

  // Seed existing history without sending old incidents when a channel is first enabled.
  const seen = new Set<string>()
  function capture(initial = false) {
    const fresh = monitor.snapshot().alerts.filter(alert => !seen.has(alert.id))
    if (!fresh.length) return
    store.transaction(() => {
      const ids = initial || muted() ? [] : targets()
      for (const alert of fresh) {
        if (!remember.run(alert.id).changes || alert.read) continue
        const event = category(alert)
        if (settings.events.includes(event)) {
          for (const target of ids) enqueue.run(alert.id, target, event, 0, Date.now())
        }
      }
    })
    for (const alert of fresh) seen.add(alert.id)
  }
  if (enabled) {
    capture(true)
    flush()
    monitor.subscribe(() => { capture(); flush() })
  }

  router.get('/', (_req, res) => res.json(status()))
  router.post('/settings', (req, res) => {
    const value = settingsSchema.parse(req.body)
    db.prepare('INSERT OR REPLACE INTO notification_settings VALUES (1,?)').run(JSON.stringify(value))
    settings = value
    res.json(status())
  })
  router.post('/subscribe', (req, res) => {
    const sub = subscriptionSchema.parse(req.body)
    db.prepare(`INSERT INTO notification_subscriptions(endpoint,value) VALUES (?,?)
      ON CONFLICT(endpoint) DO UPDATE SET value=excluded.value`).run(sub.endpoint, JSON.stringify(sub))
    res.json({ ok: true })
  })
  router.post('/unsubscribe', (req, res) => {
    const value = z.strictObject({ endpoint }).parse(req.body)
    db.prepare('DELETE FROM notification_subscriptions WHERE endpoint=?').run(value.endpoint)
    res.json({ ok: true })
  })
  router.post('/test', async (req, res) => {
    const { channel } = z.strictObject({ channel: z.enum(['telegram', 'push']).optional() }).parse(req.body ?? {})
    const ids = targets(channel)
    if (!ids.length) return res.status(409).json({ message: 'Kanal notifikasi tidak tersedia atau belum aktif.' })
    const results = await Promise.all(ids.map(id => send(id, 'test')))
    if (results.some(result => result !== 'sent')) return res.status(502).json({ message: 'Uji notifikasi gagal.' })
    res.json({ ok: true })
  })
  router.post('/read-all', (_req, res) => {
    const unread = monitor.snapshot().alerts.find(alert => !alert.read)
    if (unread) {
      db.prepare('UPDATE monitor_alerts SET acknowledged=1 WHERE acknowledged=0').run()
      monitor.ack(unread.id) // Broadcast a single updated snapshot to all tabs.
    }
    res.json({ ok: true })
  })
  const invalid: ErrorRequestHandler = (error, _req, res, next) => {
    if (!(error instanceof z.ZodError)) return next(error)
    res.status(400).json({ message: 'Data notifikasi tidak valid.' })
  }
  router.use(invalid)
  return router
}
