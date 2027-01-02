import { createHash, randomUUID } from 'node:crypto'
import { pagePaths } from '../shared/pages.ts'
import { protect, type Auth } from './access.ts'
import { monitoring, viewerServers } from './viewer.ts'
import { operationsReport } from './observations.ts'
import { notificationRouter } from './notifications.ts'
import { fileURLToPath } from 'node:url'
import express, { type ErrorRequestHandler, type Express, type Response } from 'express'
import { z } from 'zod'
import {
  accountSchema,
  backupSchema,
  idSchema,
  preferencesSchema,
  serverSchema,
} from '../shared/schema.ts'
import { balanceSettingsSchema } from '../shared/balances.ts'
import type { Monitor } from '../shared/telemetry.ts'
import type { Store } from './store.ts'
import { createLedger } from './finance/ledger.ts'
import { financeRouter } from './finance/http.ts'
import { backupRouter } from './finance/backup.ts'

const action = z.strictObject({ id: idSchema, confirmWake: z.boolean().optional() })
const draftRequest = z.strictObject({ draft: serverSchema, confirmWake: z.boolean().optional() })
const ticketSchema = z.string().min(1).max(128)
const applyRequest = draftRequest.extend({ ticket: ticketSchema })
const ackRequest = action.extend({ id: z.string().min(1).max(512) })
const restoreRequest = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('preview'), backup: backupSchema }),
  z.strictObject({ mode: z.literal('apply'), backup: backupSchema, ticket: ticketSchema }),
])

function reject(res: Response, status: number, code: string, message: string) {
  res.status(status).json({ code, message })
}

export function createApp(
  store: Store,
  monitor: Monitor,
  auth: Auth,
  port = 3000,
  dist = fileURLToPath(new URL('../dist/', import.meta.url)),
): Express {
  const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`])
  const app = express()
  const csrf = randomUUID()
  const streams = new Set<() => void>()
  const ledger = createLedger(store)
  const financeStreams = new Set<() => void>()
  const notifyFinance = () => financeStreams.forEach((send) => send())
  let preview: { ticket: string; digest: string; expires: number } | undefined
  app.disable('x-powered-by')
  app.disable('etag')
  app.use(async (req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Cross-Origin-Resource-Policy': 'same-origin',
    })
    const { host, origin } = req.headers
    const {edge}=auth
    const mutation = !['GET', 'HEAD'].includes(req.method)
    if (
      !host ||
      !(edge ? host===edge.host : port===0 ? host===`127.0.0.1:${req.socket.localPort}` : hosts.has(host)) ||
      (origin !== undefined && origin !== (edge?.origin??`http://${host}`)) ||
      (mutation && (!origin || req.get('X-CSRF-Token') !== csrf))
    ) {
      return reject(res, 403, 'FORBIDDEN', 'Permintaan ditolak. Muat ulang halaman lokal.')
    }
    if(edge){
      if(edge.verify){
        try {
          const assertion=req.get('Cf-Access-Jwt-Assertion')
          if(!assertion)throw Error()
          res.locals.access=await edge.verify(assertion)
        }catch{return reject(res,403,'FORBIDDEN','Login Cloudflare Access diperlukan.')}
      }
      req.headers['x-forwarded-host']=edge.host
      req.headers['x-forwarded-proto']='https'
    }
    next()
  })
  app.use('/api', express.json({ limit: '1mb' }))
  protect(app,auth,dist)
  app.get('/api/operations', (_req, res) => {
    const snapshot=monitor.snapshot()
    const primary=res.locals.member.role==='primary'
    const report=operationsReport(store.db,snapshot,port===3000 && primary ? process.env.CONTROL_CENTER_HEALTH_FILE : undefined)
    if(primary)return res.json(report)
    const servers=Object.fromEntries([...viewerServers(snapshot)].map(([key,id])=>[id,report.servers[key]]))
    res.json({at:report.at,servers})
  })
  app.use('/api/notifications', notificationRouter(store, monitor,
    port === 3000 && process.env.PANEL_NOTIFICATIONS === '1'))
  app.use('/api/finance', financeRouter(store, ledger, notifyFinance))
  app.use('/api/finance', backupRouter(store, monitor, notifyFinance))
  app.get('/api/snapshot', (_req, res) => {
    const snapshot=monitor.snapshot()
    res.json(res.locals.member.role==='primary'?{...snapshot,csrf}:monitoring(snapshot))
  })
  app.get('/api/backup', (_req, res) => res.attachment('control-center.json').json(store.backup()))
  const connections=new Map<string,number>()
  app.get('/api/events', (req, res) => {
    if (req.method === 'HEAD') return res.end()
    const {id,role}=res.locals.member
    const count=connections.get(id)??0
    if(count>=8 || (role==='viewer' && streams.size>=100))return res.set('Retry-After','15').sendStatus(429)
    connections.set(id,count+1)
    res.once('close',()=>{
      const remaining=(connections.get(id)??1)-1
      if(remaining)connections.set(id,remaining)
      else connections.delete(id)
    })
    res.type('text/event-stream')
    const deadline=Math.min(res.locals.expires,Date.now()+60000)
    const expire=setTimeout(()=>res.end('event: renew\ndata: {}\n\n'),Math.max(0,deadline-Date.now()))
    const unwatch=auth.ids.watch(res.locals.member.id,()=>res.end())
    function valid(){
      if(res.writableEnded||res.destroyed)return false
      if(Date.now()<deadline && JSON.stringify(auth.ids.member(res.locals.member.id))===JSON.stringify(res.locals.member))return true
      res.end();return false
    }
    // A slow tab only needs the latest snapshot once its socket drains.
    let pending = false
    function send() {
      if (!valid() || pending) return
      if (res.writableNeedDrain) {
        pending = true
        res.once('drain', () => {
          pending = false
          send()
        })
        return
      }
      const snapshot=monitor.snapshot()
      res.write(`data: ${JSON.stringify(res.locals.member.role==='primary'?snapshot:monitoring(snapshot))}\n\n`)
    }
    send()
    let queued = false
    function sendFinance() {
      if (queued || !valid() || res.locals.member.role==='viewer') return
      if (res.writableNeedDrain) {
        queued = true
        res.once('drain', () => {
          queued = false
          sendFinance()
        })
      } else res.write(`event: finance\ndata: ${JSON.stringify({ revision: ledger.revision() })}\n\n`)
    }
    financeStreams.add(sendFinance)
    sendFinance()
    streams.add(send)
    const unsubscribe = monitor.subscribe(send)
    const heartbeat = setInterval(() => {
      if (valid() && !res.writableNeedDrain) res.write(': heartbeat\n\n')
    }, 15_000)
    res.once('close', () => {
      clearInterval(heartbeat)
      clearTimeout(expire)
      unwatch()
      streams.delete(send)
      financeStreams.delete(sendFinance)
      unsubscribe()
    })
  })

  // Inventory writes bypass the monitor's own subscription notifications.
  function inventoryChanged(res: Response) {
    for (const send of streams) send()
    notifyFinance()
    res.json({ ok: true })
  }
  app.post('/api/accounts', (req, res) => {
    store.saveAccount(accountSchema.parse(req.body))
    inventoryChanged(res)
  })
  app.post('/api/balance-settings', (req, res) => {
    store.saveBalanceSettings(balanceSettingsSchema.parse(req.body))
    for (const send of streams) send()
    res.json({ ok: true })
  })
  app.post('/api/preferences', (req, res) => {
    store.savePreferences(preferencesSchema.parse(req.body))
    inventoryChanged(res)
  })
  app.delete('/api/accounts/:id', (req, res) => {
    store.removeAccount(idSchema.parse(req.params.id))
    inventoryChanged(res)
  })
  app.delete('/api/servers/:id', (req, res) => {
    const id = idSchema.parse(req.params.id)
    store.removeServer(id)
    monitor.remove(id)
    res.json({ ok: true })
  })
  app.post('/api/servers/probe', async (req, res) => {
    const { draft, confirmWake } = draftRequest.parse(req.body)
    res.json({ ticket: await monitor.probe(draft, confirmWake) })
  })
  app.post('/api/servers/apply', (req, res) => {
    const { draft, ticket, confirmWake } = applyRequest.parse(req.body)
    monitor.apply(draft, ticket, confirmWake)
    res.json({ ok: true })
  })
  app.post('/api/servers/poll', async (req, res) => {
    const { id, confirmWake } = action.parse(req.body)
    await monitor.poll(id, confirmWake)
    if (monitor.snapshot().health[id]?.error)
      return reject(res, 502, 'READ_FAILED', 'Gagal membaca metrik. Periksa koneksi server.')
    res.json({ ok: true })
  })
  app.post('/api/servers/pause', (req, res) => {
    monitor.pause(action.parse(req.body).id)
    res.json({ ok: true })
  })
  app.post('/api/servers/rollback', (req, res) => {
    monitor.rollback(action.parse(req.body).id)
    res.json({ ok: true })
  })
  app.post('/api/alerts/ack', (req, res) => {
    const { id } = ackRequest.parse(req.body)
    monitor.ack(id)
    res.json({ ok: true })
  })
  app.post('/api/restore', (req, res) => {
    const body = restoreRequest.parse(req.body)
    const digest = createHash('sha256')
      .update(JSON.stringify([body.backup, store.inventory(), store.revision(), ledger.revision()]))
      .digest('hex')
    if (body.mode === 'preview') {
      const conflicts = store.restore(body.backup, 'preview')
      preview = { ticket: randomUUID(), digest, expires: Date.now() + 300_000 }
      return res.json({ ticket: preview.ticket, conflicts })
    }
    const current = preview
    if (current?.ticket === body.ticket) preview = undefined
    if (
      !current ||
      current.ticket !== body.ticket ||
      current.digest !== digest ||
      current.expires <= Date.now()
    ) {
      return reject(
        res,
        409,
        'STALE_PREVIEW',
        'Pratinjau ulang sebelum mengganti seluruh inventaris dan preferensi.',
      )
    }
    store.restore(body.backup, 'apply')
    monitor.reset()
    notifyFinance()
    res.json({ ok: true })
  })
  app.use(express.static(dist, { redirect: false }))
  app.get(Object.values(pagePaths).filter(path => path !== '/'), (_req, res) => {
    res.sendFile('index.html', { root: dist })
  })
  app.use((_req, res) => reject(res, 404, 'NOT_FOUND', 'Tidak ditemukan.'))
  const handleError: ErrorRequestHandler = (error, req, res, next) => {
    if (res.headersSent) return next(error)
    if (error?.status === 413) return reject(res, 413, 'TOO_LARGE', 'Ukuran JSON maksimal 1 MiB.')
    if (error instanceof z.ZodError || error?.type === 'entity.parse.failed') {
      return reject(res, 400, 'INVALID_REQUEST', 'Format data tidak valid.')
    }
    if (error?.errstr === 'constraint failed' && req.method === 'DELETE') {
      return reject(
        res,
        409,
        'IN_USE',
        req.path.startsWith('/api/accounts/')
          ? 'Akun memiliki riwayat keuangan. Arsipkan di Penghasilan.'
          : 'Server masih dirujuk akun.',
      )
    }
    if (req.path === '/api/servers/probe' || req.path === '/api/servers/apply') {
      return reject(res, 400, 'RETEST', 'Periksa konfigurasi SSH dan uji ulang koneksi.')
    }
    reject(res, 400, 'INVALID_REQUEST', 'Permintaan gagal. Periksa data dan konfigurasi lokal.')
  }
  app.use(handleError)
  return app
}
