import { useEffect, useRef, useState } from 'react'
import {
  batchSchema,
  moneyFields,
  type Batch,
  type Issue,
  type Preview,
  type Receipt,
  type Row,
  type Source,
} from '../../shared/finance'
import { parseCsv, template } from '../../shared/finance-csv'
import type { Account } from '../../shared/schema'
import { apply, preview } from './client'
import type { Candidate } from './ocr'
import {
  AccountPicker,
  draft,
  inputRow,
  kinds,
  localTime,
  Observation,
  RowEditor,
  type Draft,
} from './RowEditor'
import './import.css'

const sources = { manual: 'Manual', ocr: 'Gambar (OCR)', csv: 'CSV' }
const actions = { add: 'Tambah', update: 'Perbarui', clear: 'Hapus', skip: 'Lewati' }
const csvKinds = ['day', 'stat', 'linked', 'adjustment', 'withdrawal', 'expense']

function dollars(value: string) {
  const [whole, fraction = ''] = value.split('.')
  return `$${whole}.${fraction.replace(/0+$/, '').padEnd(4, '0')}`
}

function summary(row: Row | null) {
  if (!row) return '—'
  switch (row.kind) {
    case 'day':
      return (
        <>
          <span>{dollars(row.amount)}</span>
          {row.provisional && ' · sementara'}
        </>
      )
    case 'stat':
      return (
        <>
          {row.field} {row.network} ·{' '}
          <span>{moneyFields.has(row.field) ? dollars(row.value) : row.value}</span>
        </>
      )
    case 'linked':
      return `${row.network} ${row.handle} · ${row.followers} pengikut · ${row.tasks} tugas · ${row.status}`
    case 'adjustment':
      return `${row.ref} · ${dollars(row.amount)} · ${row.included == null ? 'belum diketahui' : row.included ? 'termasuk' : 'terpisah'}`
    case 'withdrawal':
      return `${row.ref || ''} ${row.method} ${row.masked} · ${dollars(row.amount)} · ${row.status}`
    case 'expense':
      return `${row.category} ${row.serverId || ''} · ${row.currency === 'USD' ? dollars(row.amount) : `Rp${row.amount}`}`
    case 'method':
      return `${row.method} ${row.masked} · minimum ${dollars(row.minimum)}`
    case 'rate':
      return `Rp${row.idrPerUsd} per USD`
    case 'preference':
      return row.currency
    case 'archive':
      return row.archived ? 'Diarsipkan' : 'Aktif'
  }
}

function matches(account: Account | undefined, profile: string) {
  const normalize = (value: string) => value.trim().replace(/^@/, '').toLowerCase()
  return (
    account &&
    [account.username || account.alias, account.profile].some(
      (v) => v && normalize(v) === normalize(profile),
    )
  )
}

type Props = { accounts: Account[]; initial?: Row; close: () => void; timezone?: string }

export function ImportDialog({ accounts, initial, close, timezone = 'Asia/Jakarta' }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const generation = useRef(0)
  const worker = useRef<AbortController | null>(null)
  const [source, setSource] = useState<Source>('manual')
  const [observedAt, setObserved] = useState(() => new Date().toISOString())
  const [date, setDate] = useState(() => localTime(observedAt, timezone).slice(0, 10))
  const [accountId, setAccount] = useState(
    initial && 'accountId' in initial ? initial.accountId || '' : '',
  )
  const [manual, setManual] = useState(() =>
    initial
      ? draft(initial.kind, { ...initial, confirmed: false })
      : draft('day', { date, observedAt, accountId }),
  )
  const [csvKind, setCsvKind] = useState<Row['kind']>('day')
  const [expanded, setExpanded] = useState<number | null>(null)
  const [rows, setRows] = useState<Draft[]>([])
  const [profiles, setProfiles] = useState<string[]>([])
  const [confirmed, setConfirmed] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [checking, setChecking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [issues, setIssues] = useState<Issue[]>([])
  const [review, setReview] = useState<{ batch: Batch; result: Preview } | null>(null)
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const account = accounts.find((a) => a.id === accountId)
  const mismatch = source === 'ocr' && profiles.some((profile) => !matches(account, profile))
  const blocked =
    source !== 'manual' &&
    (!rows.length ||
      (source === 'ocr' &&
        (!account ||
          mismatch ||
          !confirmed ||
          rows.some((row) => row.uncertain?.length && !row.reviewed))))
  const line = (index: number) => index + (source === 'csv' ? 2 : 1)

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => {
      generation.current++
      worker.current?.abort()
      element.close()
    }
  }, [])

  function invalidate() {
    generation.current++
    setReview(null)
    setChecking(false)
    setError('')
    setIssues([])
  }

  function resetFiles() {
    invalidate()
    worker.current?.abort()
    setProgress(null)
    setExpanded(null)
    setRows([])
    setProfiles([])
    setConfirmed(false)
  }

  async function load(files: File[]) {
    if (!files.length || saving) return
    resetFiles()
    const token = generation.current
    try {
      if (source === 'csv') {
        if (files[0].size > 1024 * 1024) return setError('CSV melebihi 1 MiB.')
        const bytes = await files[0].arrayBuffer()
        if (generation.current !== token) return
        const parsed = parseCsv(new TextDecoder('utf-8', { fatal: true }).decode(bytes), csvKind)
        setIssues(parsed.issues)
        setRows(parsed.rows.map((row) => draft(row.kind, row)))
        return
      }
      const controller = new AbortController()
      worker.current = controller
      setProgress(0)
      const { scan } = await import('./ocr')
      if (controller.signal.aborted) return
      const results: Candidate[] = await scan(files, date, controller.signal, (n) => {
        if (generation.current === token) setProgress(n)
      })
      if (generation.current !== token) return
      if (!results.length) return setError('Tidak ada data terbaca. Coba lagi atau gunakan Manual.')
      setProfiles([...new Set(results.flatMap((c) => (c.profile ? [c.profile] : [])))])
      setRows(
        results.map((c) => ({
          ...draft(c.kind, { date, ...c.fields, id: '', op: 'upsert', decision: '' }),
          uncertain: c.uncertain,
        })),
      )
    } catch {
      if (generation.current === token)
        setError(
          'Berkas tidak dapat dibaca. Periksa format dan ukuran, lalu coba lagi atau gunakan Manual.',
        )
    } finally {
      if (generation.current === token) setProgress(null)
    }
  }

  async function check() {
    invalidate()
    const token = generation.current
    const inputs = (source === 'manual' ? [manual] : rows).map((row) => {
      // Corrections are full rows, not patches. Blank text keeps the saved value.
      const values = { ...row.values }
      if (source === 'manual' && initial?.id) {
        for (const [key, value] of Object.entries(initial)) {
          if (typeof value === 'string' && !values[key]?.trim()) values[key] = value
        }
      }
      const input = inputRow({ ...row, values })
      return source === 'ocr' ? { ...input, accountId, observedAt } : input
    })
    const parsed = batchSchema.safeParse({ source, rows: inputs })
    if (!parsed.success)
      return setIssues(
        parsed.error.issues.map((issue) => ({
          index: line(Number(issue.path[1] ?? 0)),
          field: String(issue.path[2] ?? 'data'),
          message: issue.code === 'custom' ? issue.message : 'Lengkapi atau periksa nilai ini.',
        })),
      )
    const batch = parsed.data
    const unknown = batch.rows.flatMap((row, index) =>
      'accountId' in row && row.accountId && !accounts.some((a) => a.id === row.accountId)
        ? [{ index: line(index), field: 'accountId', message: 'ID akun tidak ditemukan.' }]
        : [],
    )
    if (unknown.length) return setIssues(unknown)
    setChecking(true)
    try {
      const result = await preview(batch)
      if (generation.current !== token) return
      setReview({ batch, result })
      setIssues(result.issues.map((issue) => ({ ...issue, index: line(issue.index) })))
    } catch {
      if (generation.current === token) setError('Pratinjau gagal. Periksa data dan koneksi lokal.')
    } finally {
      if (generation.current === token) setChecking(false)
    }
  }

  async function save() {
    if (!review?.result.ticket || blocked || saving || issues.length) return
    setSaving(true)
    try {
      setReceipt(await apply(review.batch, review.result.ticket))
      dialog.current?.scrollTo(0, 0)
    } catch {
      invalidate()
      setError(
        'Penyimpanan belum terkonfirmasi. Data atau tiket mungkin berubah. Lakukan pratinjau ulang.',
      )
    } finally {
      setSaving(false)
    }
  }

  function resolveDuplicate(index: number, id?: string) {
    invalidate()
    const current = source === 'manual' ? manual : rows[index]
    const values = { ...current.values, id: id || '', decision: id ? '' : 'distinct' }
    const next = { ...current, values }
    if (source === 'manual') setManual(next)
    else setRows(rows.map((row, i) => (i === index ? next : row)))
  }

  const header = template(csvKind).trim()
  return (
    <dialog
      ref={dialog}
      className="cc-dialog import-dialog"
      aria-labelledby="import-title"
      onCancel={(e) => {
        if (saving) e.preventDefault()
      }}
      onClose={(e) => {
        if (!e.currentTarget.open) close()
      }}
    >
      <div className="cc-row">
        <h1 id="import-title">Perbarui Data</h1>
        <button className="btn" disabled={saving} onClick={() => dialog.current?.close()}>
          Tutup
        </button>
      </div>
      {receipt ? (
        <p className="cc-success" role="status">
          Tersimpan · {receipt.added} ditambahkan, {receipt.updated} diperbarui, {receipt.skipped}{' '}
          dilewati · Revisi {receipt.revision}
        </p>
      ) : (
        <fieldset className="cc-stack" disabled={saving}>
          {!initial?.id && (
            <div className="import-sources" role="group" aria-label="Sumber data">
              {(Object.keys(sources) as Source[]).map((key) => (
                <button
                  key={key}
                  className="btn"
                  aria-pressed={source === key}
                  onClick={() => {
                    if (source !== key) {
                      resetFiles()
                      setSource(key)
                    }
                  }}
                >
                  {sources[key]}
                </button>
              ))}
            </div>
          )}
          {source === 'manual' && (
            <>
              <label>
                Jenis data
                <select
                  value={manual.kind}
                  disabled={!!initial?.id}
                  onChange={(e) => {
                    invalidate()
                    const { date, observedAt, accountId } = manual.values
                    const kind = e.target.value as Row['kind']
                    setManual(
                      draft(kind, { date, observedAt, accountId: kind === 'expense' ? '' : accountId }),
                    )
                  }}
                >
                  {Object.entries(kinds).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <p className="cc-hint">
                Isian kosong tidak mengubah nilai lama. Gunakan titik desimal. Penarikan hanya dicatat
                secara lokal.
              </p>
              <RowEditor
                row={manual}
                accounts={accounts}
                timezone={timezone}
                locked={!!initial?.id}
                change={(next) => {
                  invalidate()
                  setManual(next)
                  setAccount(next.values.accountId || '')
                }}
              />
            </>
          )}
          {source === 'csv' && (
            <>
              <label>
                Jenis CSV
                <select
                  value={csvKind}
                  onChange={(e) => {
                    resetFiles()
                    setCsvKind(e.target.value as Row['kind'])
                  }}
                >
                  {csvKinds.map((key) => (
                    <option key={key} value={key}>
                      {kinds[key as Row['kind']]}
                    </option>
                  ))}
                </select>
              </label>
              <a
                download={`${csvKind}.csv`}
                href={`data:text/csv;charset=utf-8,${encodeURIComponent(template(csvKind))}`}
              >
                Unduh template CSV
              </a>
              <div className="cc-hint">
                Semua kolom wajib: <code>{header}</code>
                <br />
                UTF-8, koma, maksimal 1 MiB / 1.000 baris. Contoh tanggal 2026-01-31, waktu UTC
                2026-01-31T08:00:00Z, nominal 1.25, boolean true/false.
              </div>
              <details>
                <summary>Daftar ID akun</summary>
                {accounts.map((a) => (
                  <p key={a.id}>
                    {a.alias} · <code>{a.id}</code>
                  </p>
                ))}
              </details>
              <label>
                Berkas CSV
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(e) => {
                    void load(Array.from(e.target.files || []))
                    e.target.value = ''
                  }}
                />
              </label>
            </>
          )}
          {source === 'ocr' && (
            <>
              <fieldset className="cc-grid" disabled={progress !== null}>
                <AccountPicker
                  accounts={accounts}
                  value={accountId}
                  change={(id) => {
                    invalidate()
                    setAccount(id)
                    setConfirmed(false)
                  }}
                />
                <label>
                  Tanggal acuan gambar
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => {
                      resetFiles()
                      setDate(e.target.value)
                    }}
                  />
                </label>
                <Observation
                  timezone={timezone}
                  value={observedAt}
                  change={(iso) => {
                    invalidate()
                    setObserved(iso)
                  }}
                />
              </fieldset>
              <label
                className="import-drop"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  if (date) void load(Array.from(e.dataTransfer.files))
                }}
              >
                Letakkan atau pilih gambar · OCR lokal
                <span className="cc-hint">
                  Maks. 6 PNG, JPEG atau WebP · 8 MiB dan 12 MP per gambar. Gambar tidak dikirim.
                </span>
                <input
                  type="file"
                  multiple
                  disabled={!date}
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    void load(Array.from(e.target.files || []))
                    e.target.value = ''
                  }}
                />
              </label>
              {progress !== null && (
                <div className="cc-row">
                  <progress aria-label="Membaca gambar" value={progress} max={1} />
                  <button className="btn" onClick={resetFiles}>
                    Batal OCR
                  </button>
                </div>
              )}
              {!!rows.length && (
                <>
                  {profiles.length > 0 && <p>Profil terbaca: {profiles.join(', ')}</p>}
                  {mismatch && <p role="alert">Profil tidak cocok. Pilih akun yang sesuai.</p>}
                  <label className="cc-check">
                    <input
                      type="checkbox"
                      disabled={!account || mismatch}
                      checked={confirmed}
                      onChange={(e) => {
                        invalidate()
                        setConfirmed(e.target.checked)
                      }}
                    />
                    Saya konfirmasi akun tujuan: {account?.alias || '—'}
                  </label>
                </>
              )}
            </>
          )}
          {source !== 'manual' &&
            rows.map((row, index) => (
              <details
                key={index}
                open={source === 'ocr' || expanded === index}
                onToggle={(e) => {
                  if (source !== 'csv') return
                  if (e.currentTarget.open) setExpanded(index)
                  else setExpanded((old) => (old === index ? null : old))
                }}
                className="import-record"
              >
                <summary>
                  Baris {line(index)} · {kinds[row.kind]} · {row.values.date}
                </summary>
                {(source === 'ocr' || expanded === index) && (
                  <RowEditor
                    row={row}
                    accounts={accounts}
                    timezone={timezone}
                    ocr={source === 'ocr'}
                    change={(next) => {
                      invalidate()
                      setRows(rows.map((r, i) => (i === index ? next : r)))
                    }}
                  />
                )}
                {source === 'ocr' && (
                  <button
                    className="btn"
                    onClick={() => {
                      invalidate()
                      setRows(rows.filter((_, i) => i !== index))
                    }}
                  >
                    Abaikan baris {line(index)}
                  </button>
                )}
              </details>
            ))}
          {error && <p role="alert">{error}</p>}
          {!!issues.length && (
            <div role="alert">
              {issues.map((issue, i) => (
                <p key={i}>
                  Baris {issue.index} · {issue.field}: {issue.message}
                </p>
              ))}
            </div>
          )}
          {review && (
            <section className="cc-stack" aria-label="Perubahan">
              <h2>Pratinjau · {sources[source]}</h2>
              {review.result.changes.map(({ index, before, after, action }) => {
                const row = review.batch.rows[index]
                return (
                  <div className="cc-diff" key={index}>
                    <strong>
                      Baris {line(index)} · {actions[action]} · {kinds[row.kind]}
                    </strong>
                    <div>
                      {'accountId' in row && row.accountId ? row.accountId : 'Umum'} · {row.date} ·{' '}
                      {row.observedAt}
                    </div>
                    {before?.id && <div>ID: {before.id}</div>}
                    <del>{summary(before)}</del> → {summary(after)}
                    {review.result.issues.some(
                      (issue) => issue.index === index && issue.field === 'decision',
                    ) && (
                      <div className="cc-row">
                        {before?.id && (
                          <button className="btn" onClick={() => resolveDuplicate(index, before.id)}>
                            Gunakan ID lama
                          </button>
                        )}
                        {(row.kind === 'expense' || row.kind === 'withdrawal') && (
                          <button className="btn" onClick={() => resolveDuplicate(index)}>
                            Konfirmasi transaksi baru
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </section>
          )}
          <div className="cc-actions">
            <button className="btn" disabled={checking || blocked} onClick={check}>
              {checking ? 'Memeriksa…' : 'Pratinjau'}
            </button>
            <button
              className="btn primary"
              disabled={blocked || !!issues.length || !review?.result.ticket}
              onClick={save}
            >
              {saving ? 'Menyimpan…' : 'Simpan'}
            </button>
          </div>
        </fieldset>
      )}
    </dialog>
  )
}
