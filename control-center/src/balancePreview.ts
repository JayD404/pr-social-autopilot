import { createContext, useContext, useEffect, useState } from 'react'
import { z } from 'zod'
import { assess, balanceSettingsSchema as preferences, dollars, reading, transition, units, type Reading } from '../shared/balances.ts'
import { mutate } from './api.ts'
import type { Alert, Snapshot } from '../shared/telemetry.ts'

import {useMember} from './member.ts'
import {authorize} from '../shared/access.ts'
export { preferences }
const store = z.object({
  settings: preferences,
  readings: z.record(z.string(), reading), above: z.record(z.string(), z.boolean()),
  alerts: z.array(z.object({ id:z.string(), at:z.number(), accountId:z.string(), serverId:z.string(), message:z.string(), read:z.boolean() })),
})
type Store = z.infer<typeof store>
type Account = Snapshot['accounts'][number]
const empty: Store = { settings: {limit:'', overrides:{}, minutes:30, enabled:false}, readings:{}, above:{}, alerts:[] }
const demo = location.host === '127.0.0.1:3107'
function load(key:string): Store {
  if (!demo) return empty
  try { return store.parse(JSON.parse(localStorage.getItem(key) ?? 'null')) } catch { return empty }
}
function example(accounts: Account[], now: number): Store {
  const readings: Store['readings'] = {}
  for (const [i, account] of accounts.entries()) {
    if (i >= 3) break
    readings[account.id] = {amount:['0.42','1.08','0.07'][i], at:now - (i === 2 ? 150 : 2 + i) * 60000, status:'Aktif', failed:false}
  }
  return { ...empty, readings }
}

function update(state: Store, accounts: Account[], now: number, previous?: Store) {
  const above = {...state.above}
  const alerts = [...state.alerts]
  for (const account of accounts) {
    const {id, alias, serverId} = account
    const {settings} = state
    const row = assess(state.readings[id], settings.overrides[id] || settings.limit, settings.minutes, now)
    const next = transition(above[id] === true, row)
    above[id] = next.above && (settings.enabled || above[id] === true)
    if (!settings.enabled) continue
    const add = (message:string) => alerts.unshift({id:`demo:${crypto.randomUUID()}`, accountId:id, serverId,
      message:`Simulasi · ${alias} · ${message}`, at:now, read:false})
    if (next.notify) add(`Saldo ${dollars(row.value)} mencapai batas ${dollars(row.limit)}`)
    if (previous) {
      const before = assess(previous.readings[id], '', settings.minutes, now)
      if (row.issue && before.status !== row.status) add(`Status akun ${row.status}`)
      if (row.value === null && before.label !== row.label) add(row.label)
    }
  }
  return {...state, above, alerts:alerts.slice(0,100)}
}

export function useBalancePreview(data?: Snapshot) {
  const member=useMember()
  const key='panel-saldo-simulation-v1:'+member.id
  const allowed=authorize(member,'GET','/saldo')
  const [state, setState] = useState(()=>allowed?load(key):empty)
  const [now, setNow] = useState(Date.now)
  const [error, setError] = useState(false)
  const accounts = allowed ? data?.accounts ?? [] : []
  const initial = allowed && demo && !Object.keys(state.readings).length && accounts.length > 0
  const current = initial ? {...state, readings:example(accounts, now).readings} : state
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (initial) setState(current)
    else if (allowed && demo && data) {
      try { localStorage.setItem(key, JSON.stringify(state)); setError(false) } catch { setError(true) }
    }
  }, [state, initial, !!data])
  const {settings, readings} = current
  const activeSettings = demo ? settings : (data?.balanceSettings ?? empty.settings)
  const activeReadings = demo ? readings : (data?.balances ?? {})
  const rows = accounts.map(account => {
    const sample = activeReadings[account.id]
    return {account, sample, server:data?.servers.find(s => s.id === account.serverId)?.label ?? '—',
      ...assess(sample, activeSettings.overrides[account.id] || activeSettings.limit, activeSettings.minutes, now)}
  })
  const fresh = rows.filter(r => r.value !== null)
  const total = fresh.length ? fresh.reduce((sum,r) => sum + r.value!, 0n) : null
  function simulate(account: Account, sample: Reading) {
    if (!demo) return
    const time = Date.now()
    setNow(time)
    setState(old => {
      const changed = {...old, readings:{...old.readings, [account.id]:sample}}
      return update(changed, [account], time, old)
    })
  }
  async function save(next: Store['settings']) {
    if (!demo) {
      await mutate('/api/balance-settings', next)
      return
    }
    setState(old => {
      const above = {...old.above}
      for (const {id} of accounts) {
        const limit = next.overrides[id] || next.limit
        const prior = old.settings.overrides[id] || old.settings.limit
        if ((limit && units(limit)) !== (prior && units(prior))) above[id] = false
      }
      return update({...old, settings: next, above}, accounts, Date.now())
    })
  }
  function ack(id?: string) {
    setState(old => ({...old, alerts:old.alerts.map(a => !id || id === a.id ? {...a,read:true} : a)}))
  }
  return {demo, rows, total, count:fresh.length, ready:rows.filter(r=>r.ready).length, settings: activeSettings, save, simulate,
    now, alerts:(demo ? current.alerts : []) as Alert[], ack, error, reset:() => { if (demo) {setNow(Date.now()); setState(example(accounts,Date.now()))} }}
}
export const BalanceContext = createContext<ReturnType<typeof useBalancePreview> | null>(null)
export function useBalances() {
  const value = useContext(BalanceContext)
  if (!value) throw new Error('BalanceContext missing')
  return value
}
