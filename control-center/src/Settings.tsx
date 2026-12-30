import { useState } from 'react'
import { Download, Upload } from 'lucide-react'
import type { BackupV1, Conflict } from '../shared/schema.ts'
import type { Snapshot } from '../shared/telemetry.ts'
import { mutate } from './api.ts'
import { Dialog, ServerRows } from './Inventory.tsx'
import './forms.css'

const zones = ['UTC', ...Intl.supportedValuesOf('timeZone')]
type Preview = { ticket: string; conflicts: Conflict[] }

function Backup({ data }: { data: Snapshot }) {
  const [preview, setPreview] = useState<(Preview & { backup: BackupV1 })>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  async function inspect(file: File) {
    setBusy(true)
    setDone(false)
    setError('')
    try {
      if (file.size > 1024 * 1024) throw new Error('Ukuran berkas melebihi 1 MiB.')
      const backup: BackupV1 = JSON.parse(await file.text())
      const result = await mutate<Preview>('/api/restore', { backup, mode: 'preview' })
      setPreview({ ...result, backup })
    } catch (err) {
      setError(err instanceof SyntaxError ? 'Berkas JSON tidak valid.' : err instanceof Error ? err.message : 'Berkas tidak dapat dibaca.')
    } finally { setBusy(false) }
  }
  return <section className="panel cc-section cc-stack">
    <div className="cc-row">
      <h2>Cadangan lokal</h2>
      <a className="btn" href="/api/backup" download="prsocial-v1.json"><Download size={15} />Unduh JSON</a>
    </div>
    <p className="cc-hint">Cadangan versi 1 berisi inventaris dan preferensi, tanpa alias SSH, metrik, atau log. Simpan berkas di tempat aman.</p>
    <form className="cc-row" onSubmit={event => {
      event.preventDefault()
      const file = new FormData(event.currentTarget).get('backup')
      if (file instanceof File) void inspect(file)
    }}>
      <label>Impor JSON (maks. 1 MiB)<input name="backup" type="file" accept=".json,application/json" required disabled={busy} onChange={() => { setDone(false); setError('') }} /></label>
      <button className="btn" disabled={busy}><Upload size={15} />{busy ? 'Memeriksa…' : 'Pratinjau impor'}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {done && <p role="status" className="cc-success">Impor selesai. Atur kembali alias SSH sebelum memantau server.</p>}
    {preview && <Dialog title="Pratinjau impor" action="Ganti semua data" destructive close={() => setPreview(undefined)}
      submit={async () => {
        await mutate('/api/restore', { backup: preview.backup, mode: 'apply', ticket: preview.ticket })
        setDone(true)
      }}>
      <p>Lokal: {data.accounts.length} akun dan {data.servers.length} server.<br />Cadangan: {preview.backup.accounts.length} akun dan {preview.backup.servers.length} server.</p>
      <div className="cc-diff"><strong>{preview.conflicts.length} konflik</strong>
        {preview.conflicts.length > 0 && <ul>{preview.conflicts.map((c, i) => <li key={i}>{c.entity === 'account' ? 'Akun' : 'Server'} · {c.field === 'id' ? 'ID' : 'Alias'}: {c.value}</li>)}</ul>}
      </div>
      <p className="cc-warning">Seluruh inventaris dan preferensi lokal akan diganti, termasuk data tanpa konflik. Semua server akan dijeda dan alias SSH dihapus.</p>
      <label className="cc-check"><input type="checkbox" required />Saya setuju mengganti seluruh inventaris dan preferensi.</label>
    </Dialog>}
  </section>
}

export default function Settings({ data }: { data: Snapshot }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const preferences = data.preferences
  return <div className="cc-stack">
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
        <label>Zona waktu tampilan<input list="cc-zones" name="timezone" required defaultValue={preferences.timezone} /></label>
        <datalist id="cc-zones">{zones.map(z => <option key={z} value={z} />)}</datalist>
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
    <Backup data={data} />
  </div>
}
