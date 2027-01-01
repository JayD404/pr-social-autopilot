import { expect, it } from 'vitest'
import { defaults, duration, severity, swapPercent } from '../shared/resources.ts'
import { evaluateResources } from '../server/resource-alerts.ts'
import { createHistory } from '../server/history.ts'
import { Store } from '../server/store.ts'

it('distinguishes unmeasured swap, configured zero and threshold edges', () => {
  const memory = {total:100,used:30,swapTotal:0,swapUsed:0}
  expect(swapPercent()).toBeNull()
  expect(swapPercent(memory)).toBeNull()
  expect(swapPercent({...memory,swapTotal:100})).toBe(0)
  expect([null,69,70,85].map(n=>severity(n,defaults.RAM))).toEqual(['Belum terukur','Normal','Waspada','Kritis'])
  expect(duration(3*86400+13*3600+660)).toBe('3 hari 13 jam 11 menit')
  expect(duration(0)).toBe('0 detik')
})

it('requires sustained pressure, retains incidents across missing data and recovers once', () => {
  const store = new Store(':memory:')
  try {
    createHistory(store)
    const messages:string[] = []
    const record = (at:number,cpu:number|null) => evaluateResources(store.db, {
      serverId:'test',at:at*1000,cpu,ram:0,disk:0,uptime:1,reviews:{},
    },60,store.inventory().preferences,msg=>messages.push(msg))
    record(0,95); record(60,95); record(240,95); record(300,95)
    expect(messages).toHaveLength(0)
    record(360,95); record(420,null); record(480,95)
    expect(messages).toHaveLength(1)
    record(540,50); record(600,50)
    expect(messages).toHaveLength(2)
    expect(messages[1]).toContain('pulih')
  } finally {store.close()}
})
