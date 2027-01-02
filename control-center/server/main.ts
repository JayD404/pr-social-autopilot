import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { createServer } from 'node:http'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from './http.ts'
import { createMonitor } from './monitor.ts'
import { readHost } from './sources.ts'
import { openStore } from './store.ts'
import { clerkAuth } from './clerk.ts'

const home = resolve(process.env.CONTROL_CENTER_HOME || join(homedir(), '.prsocial-control'))
mkdirSync(home, { recursive: true, mode: 0o700 })
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
if (existsSync(dist)) {
  const path = relative(realpathSync(dist), realpathSync(home))
  if (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`)) {
    throw Error('Direktori data tidak boleh berada di dalam dist.')
  }
}
const aliases = join(home, 'aliases.txt')
const panelConfig = join(home, 'ssh_config')
if (existsSync(panelConfig)) process.env.CONTROL_CENTER_SSH_CONFIG = panelConfig
if (process.env.CONTROL_CENTER_ALIASES === undefined && existsSync(aliases)) {
  process.env.CONTROL_CENTER_ALIASES = readFileSync(aliases, 'utf8').trim()
}

// Acquire the port before initializing the scheduler: a second launch must not pause the first.
const server = createServer()
const auth=clerkAuth(join(home,'identity.sqlite'),3000)
server.listen(3000, '127.0.0.1', () => {
  const store = openStore(join(home, 'control.sqlite'))
  const monitor = createMonitor(store, readHost, { enabled: process.env.CONTROL_CENTER_RECOVERY === '1' })
  server.on('request', createApp(store, monitor,auth))
  console.log('Control Center tersedia di http://127.0.0.1:3000')
  function shutdown() {
    server.close()
    server.closeAllConnections()
    monitor.close()
    auth.ids.close()
    store.close()
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
})
