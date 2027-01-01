import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readEvidence } from '../server/system-health.ts'
import { describe, expect, it, vi } from 'vitest'
import { availability, type Observation } from '../shared/availability.ts'
import { createObservations, operationsReport } from '../server/observations.ts'
import type { Snapshot } from '../shared/telemetry.ts'

const point = (at: number, state: Observation['state']): Observation => ({ at, state, interval: 30 })

it('exposes only recent tunnel status and validated release metadata', () => {
  const dir = mkdtempSync(join(tmpdir(),'panel-health-'))
  const file = join(dir,'health.json')
  try {
    writeFileSync(file,JSON.stringify({tunnel:true,tunnelAt:1000,backupAt:500000,
      deployments:[{version:'invalid',at:1},{version:'v2.1.0',at:900,extra:'ignored'}]}))
    expect(readEvidence(file,2000).tunnel).toBe(true)
    const evidence = readEvidence(file,121000)
    expect(evidence.tunnel).toBeUndefined()
    expect(evidence.backupAt).toBeUndefined()
    expect(evidence.deployments).toEqual([{version:'v2.1.0',at:900}])
  } finally {unlinkSync(file);rmdirSync(dir)}
})

describe('observed availability', () => {
  it('separates availability from coverage and excludes stale time', () => {
    const result = availability([point(0, 'up'), point(60000, 'down')], 0, 240000, 4)
    expect(result).toMatchObject({ availability: 50, coverage: 50, unknown: 120000 })
    expect(result.timeline.map(b => b.down)).toEqual([0, 60000, 0, 0])
    expect(result.incidents[0].status).toBe('unknown')
  })

  it('never fills an empty window from legacy samples', () => {
    expect(availability([], 0, 60000, 1)).toMatchObject({ availability: null, coverage: 0, unknown: 60000, incidents: [] })
  })

  it('keeps an explicit pause separate from unknown time until the next observation', () => {
    expect(availability([point(0,'paused'),point(900000,'unknown')],300000,1000000,7))
      .toMatchObject({paused:600000, unknown:100000, availability:null})
  })

  it('retains an Instabox failure without claiming downtime after the automatic pause', () => {
    const report = availability([point(1000,'failed-paused')],0,900000,3)
    expect(report).toMatchObject({down:0, paused:899000, availability:null, incidentCount:1})
    expect(report.incidents[0]).toEqual({start:1000,end:1000,status:'unknown'})
  })

  it('cuts off evidence at pause and shutdown without inferring recovery on restart', () => {
    const rows = [point(0, 'down'), point(30000, 'paused'), point(50000, 'down'), point(60000, 'unknown'), point(80000, 'up')]
    const result = availability(rows, 10000, 100000, 3)
    expect(result).toMatchObject({ down: 30000, paused: 20000, unknown: 20000, up: 20000 })
    expect(result.incidents.map(i => i.status)).toEqual(['unknown', 'unknown'])
  })

  it('merges consecutive failures and requires a contiguous success for recovery', () => {
    const rows = [point(0, 'down'), point(30000, 'down'), point(60000, 'up')]
    expect(availability(rows, 0, 60000, 1).incidents).toEqual([{ start: 0, end: 60000, status: 'recovered' }])
    expect(availability(rows, 0, 50000, 1).incidents[0].status).toBe('ongoing')
  })
})

it('reports both windows, retains boundary evidence, clears targets and preserves unavailable metadata', () => {
  const db = new DatabaseSync(':memory:')
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1800000000000)
  try {
    const store = createObservations(db)
    const now = Date.now(), day = 86400000
    const snapshot: Snapshot = {
      servers: [{ id: 'vm', label: 'VM', kind: 'lightsail', alias: '', paused: false, interval: 30 }],
      preferences: { timezone: 'UTC', cpu: 70, ram: 70, disk: 75 },
      accounts: [], health: { vm: { connected: false, stale: true, lastSuccess: null, retryAt: now + 30000 } },
      processes: {}, history: [], alerts: [], balances: {},
      balanceSettings: { limit: '', overrides: {}, minutes: 30, enabled: false },
    }
    store.record('vm', now - 8 * day, 'down', 30)
    store.record('vm', now - 7 * day - 30000, 'up', 30)
    store.record('vm', now - 30000, 'down', 30)
    store.record('vm', now - 30000, 'up', 30)
    const report = operationsReport(db, snapshot)
    expect(report.servers.vm.day.up).toBeGreaterThanOrEqual(30000)
    expect(report.servers.vm.week.up).toBe(60000)
    expect(report.system).toMatchObject({ backupAt: null, tunnel: null, release: null, schedulerAt: null, nextRetryAt: now + 30000 })
    expect(db.prepare('SELECT count(*) AS n FROM observations').get()?.n).toBe(2)
    store.clear('vm')
    expect(operationsReport(db, snapshot).servers.vm.week.availability).toBeNull()
  } finally {
    clock.mockRestore()
    db.close()
  }
})
