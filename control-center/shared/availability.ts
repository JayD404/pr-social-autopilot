export type Observation = { at: number; state: 'up' | 'down' | 'paused' | 'failed-paused' | 'unknown'; interval: number }
type Incident = { start: number; end: number; status: 'ongoing' | 'recovered' | 'unknown' }

/** Ordered checks, including the predecessor of start. Durations are milliseconds. */
export function availability(rows: Observation[], start: number, end: number, count: number) {
  const width = (end - start) / count
  const timeline = Array.from({ length: count }, (_, index) => ({
    at: start + index * width, up: 0, down: 0, paused: 0, unknown: width,
  }))
  const totals = { up: 0, down: 0, paused: 0, unknown: end - start }
  const incidents: Incident[] = []
  for (const [index, row] of rows.entries()) {
    if (row.at > end) break
    // One failed SSH check followed immediately by an automatic pause proves no downtime duration.
    if (row.state === 'failed-paused' && row.at >= start)
      incidents.push({start:row.at,end:row.at,status:'unknown'})
    const state = row.state === 'failed-paused' ? 'paused' : row.state
    if (state === 'unknown') continue
    const next = rows[index + 1]
    // Pause is a durable user decision, not a measurement that becomes stale.
    const expires = state === 'paused' ? end : row.at + row.interval * 2000
    const from = Math.max(start, row.at)
    const to = Math.min(end, next?.at ?? end, expires)
    if (to <= start || to < from) continue
    totals[state] += to - from
    totals.unknown -= to - from
    for (let i = Math.floor((from - start) / width); i < count && timeline[i].at < to; i++) {
      const bucket = timeline[i]
      const duration = Math.min(to, bucket.at + width) - Math.max(from, bucket.at)
      bucket[state] += duration
      bucket.unknown -= duration
    }
    if (state === 'down') {
      const last = incidents.at(-1)
      const incident: Incident = { start: last?.end === from ? last.start : from, end: to, status: 'unknown' }
      if (next?.at === to && next.state === 'up') incident.status = 'recovered'
      else if (to === end && expires > end && (!next || next.at > end)) incident.status = 'ongoing'
      if (last?.end === from) incidents.pop()
      incidents.push(incident)
    }
  }
  const observed = totals.up + totals.down
  return {
    ...totals, timeline, incidentCount: incidents.length, incidents: incidents.slice(-20).reverse(),
    availability: observed ? 100 * totals.up / observed : null,
    coverage: 100 * observed / (end - start),
  }
}
