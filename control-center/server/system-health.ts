import { freemem, totalmem, uptime } from 'node:os'
import { readFileSync, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Snapshot } from '../shared/telemetry.ts'

type Deployment = { version:string; at:number }
type Evidence = { backupAt?: number; tunnel?: boolean; release?: string; schedulerAt?: number; deployedAt?:number; deployments?:Deployment[] }

// Only the operator can configure this local status file. Never expose its path or raw contents.
export function readEvidence(file: string | undefined, now = Date.now()): Evidence {
  if (!file || !isAbsolute(file) || file.startsWith('\\\\') || file.startsWith('//')) return {}
  try {
    const stat = statSync(file)
    if (!stat.isFile() || stat.size > 4096) return {}
    const value = JSON.parse(readFileSync(file,'utf8'))
    const timestamp = (v: number) => Number.isSafeInteger(v) && v > 0 && v <= now ? v : undefined
    const checked = timestamp(value.tunnelAt)
    const version = (v:unknown):v is string => typeof v === 'string' && /^v?\d+\.\d+\.\d+$/.test(v)
    const deployments: Deployment[] = []
    if (Array.isArray(value.deployments)) for (const item of value.deployments) {
      if (version(item?.version) && timestamp(item.at)) deployments.push({version:item.version, at:item.at})
    }
    return {
      deployments:deployments.sort((a,b)=>b.at-a.at).slice(0,10),
      backupAt: timestamp(value.backupAt), deployedAt:timestamp(value.deployedAt),
      tunnel: checked && now - checked < 120000 && typeof value.tunnel === 'boolean' ? value.tunnel : undefined,
      release: version(value.release) ? value.release : undefined,
    }
  } catch { return {} }
}

export function systemHealth(db: DatabaseSync, snapshot: Snapshot, evidence: Evidence = {}) {
  const seconds = process.uptime()
  const cpu = process.cpuUsage()
  const memory = totalmem()
  const retries = snapshot.servers.flatMap(server => {
    const at = snapshot.health[server.id]?.retryAt
    return !server.paused && at != null ? [at] : []
  })
  const size = db.prepare('SELECT page_count * page_size AS bytes FROM pragma_page_count(), pragma_page_size()').get()
  return {
    uptimeSeconds: seconds, hostUptimeSeconds: uptime(),
    // Lifetime average; 100% corresponds to one logical CPU.
    cpuPercent: seconds > 0 ? (cpu.user + cpu.system) / (seconds * 10000) : null,
    rssBytes: process.memoryUsage.rss(), hostUsedBytes: memory - freemem(), hostTotalBytes: memory,
    sqliteBytes: typeof size?.bytes === 'number' ? size.bytes : null,
    schedulerAt: evidence.schedulerAt ?? snapshot.schedulerAt ?? null,
    nextRetryAt: retries.length ? Math.min(...retries) : null,
    paused: snapshot.servers.filter(server => server.paused).length,
    targets: snapshot.servers.length,
    backupAt: evidence.backupAt ?? null, tunnel: evidence.tunnel ?? null, release: evidence.release ?? null,
    deployedAt: evidence.deployedAt ?? null,
    deployments: evidence.deployments ?? [],
  }
}
