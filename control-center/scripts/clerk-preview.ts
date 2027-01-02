import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { clerkAuth } from '../server/clerk.ts'
import { createApp } from '../server/http.ts'
import { createMonitor } from '../server/monitor.ts'
import { openStore } from '../server/store.ts'

// Real Clerk Development, synthetic inventory only. Never read operational data or connect to SSH.
const home=join(homedir(),'.prsocial-control','clerk-development')
mkdirSync(home,{recursive:true,mode:0o700})
const port=3107
const auth=clerkAuth(join(home,'identity.sqlite'),port)
process.env.CONTROL_CENTER_ALIASES=''
const store=openStore(':memory:')
const monitor=createMonitor(store,async()=>{throw Error('Monitoring offline')})
const dist=fileURLToPath(new URL('../dist-test/',import.meta.url))
const server=createApp(store,monitor,auth,port,dist).listen(port,'127.0.0.1',()=>{
  console.log(`Clerk Development · http://127.0.0.1:${port}/login`)
})
function close(){
  server.close();server.closeAllConnections()
  monitor.close();store.close();auth.ids.close()
}
process.once('SIGTERM',close)
process.once('SIGINT',close)
