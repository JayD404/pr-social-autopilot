import type { DatabaseSync } from 'node:sqlite'
import type { Sample } from '../shared/telemetry.ts'
import { swapPercent } from '../shared/resources.ts'

export function evaluateResources(db: DatabaseSync, sample: Sample, interval: number,
  preferences: {cpu:number;ram:number;disk:number}, alert: (message:string) => void) {
  const values = {cpu:sample.cpu, ram:sample.ram, disk:sample.disk, swap:swapPercent(sample.memory)}
  const thresholds = {...preferences, swap:70}
  const read = db.prepare('SELECT * FROM monitor_pressure WHERE server=? AND metric=?')
  const save = db.prepare('INSERT OR REPLACE INTO monitor_pressure VALUES(?,?,?,?,?)')
  for (const metric of Object.keys(values) as (keyof typeof values)[]) {
    const value = values[metric]
    const prev = read.get(sample.serverId,metric)
    const limit = thresholds[metric]
    const consecutive = prev && sample.at - Number(prev.at) < interval * 2000
    let open = Boolean(prev?.active)
    let count = 0
    if (value != null && value >= limit) {
      count = consecutive ? Number(prev.count) + 1 : 1
      // Complete exhaustion is urgent, transient spikes otherwise need three samples.
      if (!open && (count >= 3 || value === 100)) {
        alert(`${metric.toUpperCase()} mencapai ambang ${limit}%`)
        open = true
      }
    } else if (value != null && open) {
      alert(`${metric.toUpperCase()} pulih di bawah ambang ${limit}%`)
      open = false
    }
    save.run(sample.serverId,metric,sample.at,count,Number(open))
  }
}
