import { useEffect, useRef, useState } from 'react'
import { Download, Upload } from 'lucide-react'
import type { Account } from '../../shared/schema.ts'
import {
  maxArchive,
  readArchive,
  splitBackup,
  type RestorePreview,
} from '../../shared/finance-backup.ts'
import { mutate } from '../api.ts'
import { Dialog } from '../Inventory.tsx'
import '../forms.css'
import './backup.css'

const restore = '/api/finance/restore/'
const labels: Record<string, string> = {
  stat: 'statistik',
  linked: 'jaringan',
  day: 'pendapatan harian',
  adjustment: 'koreksi',
  withdrawal: 'penarikan',
  expense: 'biaya',
  method: 'metode WD',
  rate: 'kurs',
  preference: 'mata uang',
  archive: 'status arsip',
}

function base64(bytes: Uint8Array) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(binary)
}

export function Backup({ accounts }: { accounts: Account[] }) {
  const [preview, setPreview] = useState<RestorePreview>()
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const stage = useRef('')
  const generation = useRef(0)
  function cancel() {
    generation.current++
    if (stage.current) void mutate(restore + 'cancel', { stage: stage.current }).catch(() => {})
    stage.current = ''
  }
  useEffect(() => cancel, [])

  async function inspect(file: File) {
    const run = ++generation.current
    setBusy(true)
    setError('')
    setStatus('Memeriksa cadangan…')
    setMapping({})
    try {
      const legacy = file.name.toLowerCase().endsWith('.json')
      if (!file.size || file.size > (legacy ? 1024 * 1024 : maxArchive)) throw new Error()
      const bytes = new Uint8Array(await file.arrayBuffer())
      const { manifest, parts } = legacy ? await splitBackup(bytes) : readArchive(bytes)
      if (run !== generation.current) return
      const { stage: id } = await mutate<{ stage: string }>(restore + 'start', { manifest })
      if (run !== generation.current) {
        await mutate(restore + 'cancel', { stage: id })
        return
      }
      stage.current = id
      for (const [index, part] of parts.entries()) {
        setStatus(`Memeriksa bagian ${index + 1} dari ${parts.length}…`)
        await mutate(restore + 'part', { stage: id, index, base64: base64(part) })
        if (run !== generation.current) return
      }
      const result = await mutate<RestorePreview>(restore + 'preview', { stage: id, mapping: {} })
      if (run !== generation.current) return
      if (result.version !== (legacy ? 1 : 2)) throw new Error()
      setPreview(result)
      setStatus('')
      setBusy(false)
    } catch {
      if (run !== generation.current) return
      cancel()
      setBusy(false)
      setStatus('')
      setError(
        'Cadangan tidak dapat diperiksa. Gunakan ZIP v2 atau JSON v1 yang lengkap dan sesuai batas ukuran.',
      )
    }
  }

  async function mapOwners() {
    const id = stage.current
    setBusy(true)
    try {
      const result = await mutate<RestorePreview>(restore + 'preview', { stage: id, mapping })
      if (stage.current === id) setPreview(result)
    } catch {
      if (stage.current !== id) return
      cancel()
      setPreview(undefined)
      setError('Pemetaan gagal. Pratinjau ulang dan pilih pemilik berbeda untuk setiap riwayat.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel cc-section cc-stack financeBackup">
      <h2 id="backup-title">Cadangan lokal</h2>
      <p className="cc-warning">
        ZIP v2 berisi inventaris, preferensi, dan riwayat keuangan sensitif tanpa enkripsi. Simpan di
        tempat aman dan jangan bagikan.
      </p>
      <a className="btn" download="prsocial-v2.zip" href="/api/finance/backup">
        <Download size={15} aria-hidden />
        Unduh ZIP v2
      </a>
      <form
        className="cc-row"
        aria-labelledby="backup-title"
        method="post"
        onSubmit={(event) => {
          event.preventDefault()
          const file = new FormData(event.currentTarget).get('backup')
          if (file instanceof File) void inspect(file)
        }}
      >
        <div>
          <label htmlFor="backup-file">Pulihkan ZIP v2 (32 MiB terurai) atau JSON v1 (1 MiB)</label>
          <input
            id="backup-file"
            name="backup"
            type="file"
            required
            accept=".zip,.json"
            disabled={busy}
            onChange={() => {
              setError('')
              setStatus('')
            }}
          />
        </div>
        <button className="btn" disabled={busy}>
          <Upload size={15} aria-hidden />
          Pratinjau pemulihan
        </button>
        {busy && !preview && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              cancel()
              setBusy(false)
              setStatus('Dibatalkan.')
            }}
          >
            Batal
          </button>
        )}
      </form>
      {error && <p role="alert">{error}</p>}
      <p role="status" className="cc-success">
        {status}
      </p>
      {preview && (
        <Dialog
          title={`Pratinjau pemulihan v${preview.version}`}
          action="Ganti data lokal"
          destructive
          disabled={!preview.ticket || busy}
          close={() => {
            cancel()
            setPreview(undefined)
          }}
          submit={async () => {
            await mutate(restore + 'apply', { stage: stage.current, ticket: preview.ticket })
            stage.current = ''
            setStatus('Pemulihan selesai. Semua server dijeda dan alias SSH dikosongkan.')
          }}
        >
          <p>
            Lokal: {accounts.length} akun. Cadangan:{' '}
            {Object.entries(preview.counts)
              .map(([key, n]) => `${n} ${labels[key] ?? key}`)
              .join(', ')}
            .
          </p>
          <details className="cc-diff">
            <summary>{preview.conflicts.length} konflik inventaris</summary>
            <ul>
              {preview.conflicts.map((text, i) => (
                <li key={i}>{text}</li>
              ))}
            </ul>
          </details>
          {preview.owners.length > 0 && (
            <div className="cc-stack">
              <p>Identitas akun berubah atau hilang. Pilih pemilik setiap riwayat keuangan.</p>
              {preview.owners.map((id) => {
                const owner = accounts.find((a) => a.id === id)
                return (
                  <label key={id}>
                    Riwayat {owner?.alias} · {owner?.username} ({id})
                    <select
                      required
                      name={`owner-${id}`}
                      disabled={busy || !!preview.ticket}
                      value={Object.hasOwn(mapping, id) ? mapping[id] : ''}
                      onChange={(e) => setMapping({ ...mapping, [id]: e.target.value })}
                    >
                      <option value="">Pilih pemilik</option>
                      {preview.targets.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.alias} · {t.username} ({t.id})
                        </option>
                      ))}
                    </select>
                  </label>
                )
              })}
              {!preview.ticket && (
                <button
                  className="btn"
                  type="button"
                  disabled={
                    busy || preview.owners.some((id) => !Object.hasOwn(mapping, id) || !mapping[id])
                  }
                  onClick={mapOwners}
                >
                  Periksa pemetaan
                </button>
              )}
            </div>
          )}
          <p className="cc-warning">
            {preview.version === 2
              ? 'Seluruh inventaris, preferensi, dan keuangan lokal akan diganti.'
              : 'Inventaris dan preferensi akan diganti. Keuangan lokal dipertahankan.'}{' '}
            Semua server akan dijeda dan alias SSH dihapus.
          </p>
          {preview.ticket && (
            <label className="cc-check">
              <input name="confirmed" type="checkbox" required />
              Saya setuju mengganti data sesuai pratinjau
              {preview.owners.length > 0 ? ' dan mengonfirmasi pemilik riwayat' : ''}.
            </label>
          )}
        </Dialog>
      )}
    </section>
  )
}
