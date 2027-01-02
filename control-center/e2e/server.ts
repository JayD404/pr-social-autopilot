import { fileURLToPath } from 'node:url'
import express from 'express'
import { createApp } from '../server/http.ts'
import { createMonitor } from '../server/monitor.ts'
import { openStore } from '../server/store.ts'
import { fixtureAccess } from '../tests/fixtureAccess.ts'

const port = 3117
const host = '127.0.0.1'
const dist = fileURLToPath(new URL('../dist-fixture/', import.meta.url))
process.env.CONTROL_CENTER_ALIASES = ''
let sshCalls = 0

function fixture() {
  const store = openStore(':memory:')
  const monitor = createMonitor(store, async () => {
    sshCalls++
    throw new Error('SSH dilarang selama pengujian')
  })
  const auth=fixtureAccess()
  const primary=auth.session
  auth.session=async req=>req.get('X-Fixture-Viewer')==='1'
    ? {id:'user_viewer',email:'viewer@example.org',name:'Pengamat',expires:Date.now()+60000}
    : primary(req)
  return {
    app: createApp(store, monitor, auth, port, dist),
    close() {
      auth.ids.close()
      monitor.close()
      store.close()
    },
  }
}

// Keep test controls outside the production router. Never reset the SSH counter.
let current = fixture()
const server = express()
server.use('/__test', (req, res, next) => {
  if (req.headers.host !== `${host}:${port}` || req.headers.origin || req.get('X-Playwright') !== '1') {
    return res.sendStatus(403)
  }
  next()
})
server.get('/__test/ssh', (_req, res) => res.json({ sshCalls }))
server.post('/__test/reset', (_req, res) => {
  current.close()
  current = fixture()
  res.sendStatus(204)
})
server.use((req, res, next) => current.app(req, res, next))
server.listen(port, host)
