import { useState } from 'react'
import type { Snapshot } from '../shared/telemetry.ts'
import { mutate } from './api.ts'
import { ServerRows } from './Inventory.tsx'
import './forms.css'
import ResourceLimits from './ResourceLimits.tsx'
import { BalanceSettings } from './Balances.tsx'

const zones = ['UTC', ...Intl.supportedValuesOf('timeZone')]

export default function Settings({ data }: { data: Snapshot }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const preferences = data.preferences
  return <div className="cc-stack settingsCards">
    <BalanceSettings />
    <form className="panel cc-section cc-stack" key={JSON.stringify(preferences)}
      onChange={() => { setSaved(false); setError('') }} onSubmit={async event => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        setBusy(true)
        setError('')
        setSaved(false)
        try {
          await mutate('/api/preferences', {
            timezone: String(form.get('timezone')).trim(), cpu: Number(form.get('cpu')),
            ram: Number(form.get('ram')), disk: Number(form.get('disk')),
          })
          setSaved(true)
        } catch (err) { setError(err instanceof Error ? err.message : 'Gagal menyimpan preferensi.') }
        finally { setBusy(false) }
      }}>
      <h2>Preferensi</h2>
      <fieldset className="cc-grid" disabled={busy}>
        <label>Zona waktu tampilan<select name="timezone" required defaultValue={preferences.timezone}>
          {[...new Set(['Asia/Makassar','Asia/Jakarta','Asia/Jayapura',preferences.timezone,...zones])].map(z => <option key={z}>{z}</option>)}
        </select></label>
        {(['cpu', 'ram', 'disk'] as const).map(name => <label key={name}>Ambang {name === 'disk' ? 'disk' : name.toUpperCase()} (%)
          <input type="number" required min={0} max={100} step="any" name={name} defaultValue={preferences[name]} />
        </label>)}
      </fieldset>
      <div className="cc-actions">
        {error && <p role="alert">{error}</p>}
        {saved && <p role="status" className="cc-success">Preferensi disimpan.</p>}
        <button className="btn primary" disabled={busy}>Simpan preferensi</button>
      </div>
    </form>
    <section className="panel cc-section">
      <h2>Pemantauan server</h2>
      <p className="cc-hint">Pilih Edit untuk mengaktifkan pemantauan atau mengubah interval (30–900 detik).</p>
      <ServerRows data={data} compact />
    </section>
    <ResourceLimits />
  </div>
}
