import { useState } from 'react'
import { defaults, type Limits } from '../shared/resources.ts'

import {useMember} from './member.ts'
const names = Object.keys(defaults) as (keyof Limits)[]
function valid(limits: Limits) {
  return names.every(name => {
    const pair = limits?.[name]
    return Array.isArray(pair) && pair.length === 2 && pair.every(Number.isFinite) &&
      pair[0] >= 0 && pair[0] < pair[1] && pair[1] <= 100
  })
}
export function readLimits(key:string): Limits {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (valid(saved)) return saved
  } catch { /* Storage may be disabled. */ }
  return defaults
}
export default function ResourceLimits() {
  const key='panel-gauges-v1:'+useMember().id
  const [limits,setLimits] = useState(()=>readLimits(key))
  const [status,setStatus] = useState('')
  return <form className="panel cc-section cc-stack" onSubmit={e => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const next = Object.fromEntries(names.map(name => [name, form.getAll(name).map(Number)])) as Limits
    if (!valid(next)) return setStatus('Ambang waspada harus lebih rendah daripada ambang kritis.')
    try {
      localStorage.setItem(key, JSON.stringify(next))
      setLimits(next)
      setStatus('Warna indikator disimpan di browser ini.')
    } catch { setStatus('Penyimpanan browser tidak tersedia.') }
  }}>
    <h2>Warna indikator server</h2>
    <p className="cc-hint">Berlaku di browser ini. Ambang notifikasi diatur terpisah di Preferensi.</p>
    {names.map(name => <div className="cc-grid" key={name}>
      {['Waspada','Kritis'].map((label,i) => <label key={label}>{name} · {label} (%)
        <input type="number" name={name} required min="0" max="100" defaultValue={limits[name][i]} />
      </label>)}
    </div>)}
    <div className="cc-actions"><span role="status">{status}</span><button className="btn">Simpan indikator</button></div>
  </form>
}
