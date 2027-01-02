import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Pause, Pencil, Plus, Radio, RotateCcw, Search, Server as ServerIcon, Trash2 } from 'lucide-react'
import type { Account, Server } from '../shared/schema.ts'
import type { Snapshot } from '../shared/telemetry.ts'
import { mutate } from './api.ts'
import './forms.css'
import { AccountBalance } from './Balances.tsx'
import {useMember} from './member.ts'
import {authorize} from '../shared/access.ts'

type Close = { close: () => void }

export function Dialog({ title, close, children, submit, action, disabled, destructive }: Close & {
  title: string; children: ReactNode; submit: () => Promise<unknown>; action: string
  disabled?: boolean; destructive?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { ref.current?.showModal() }, [])

  return <dialog className="cc-dialog" ref={ref} aria-labelledby={heading} onClose={close}>
    <h1 id={heading}>{title}</h1>
    <form className="cc-stack" onSubmit={async event => {
      event.preventDefault()
      if (busy || disabled) return
      setBusy(true)
      setError('')
      try {
        await submit()
        ref.current?.close()
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Perubahan gagal disimpan.')
        setBusy(false)
      }
    }}>
      <fieldset className="cc-stack" disabled={busy}>{children}</fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="cc-actions">
        <button type="button" className="btn" onClick={() => ref.current?.close()}>Batal</button>
        <button className={destructive ? 'btn cc-danger' : 'btn primary'} disabled={busy || disabled}>
          {busy ? 'Memproses…' : action}
        </button>
      </div>
    </form>
  </dialog>
}

function AccountEditor({ account, servers, close }: Close & { account?: Account; servers: Server[] }) {
  const [draft, set] = useState<Account>(() => account ?? {
    id: crypto.randomUUID(), alias: '', username: '', email: '', profile: '', serverId: '', notes: '', createdDate: '',
  })
  const field = (key: keyof Account) => ({ value: draft[key], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => set({ ...draft, [key]: e.target.value }) })
  return <Dialog title={account ? 'Edit akun' : 'Tambah akun'} close={close} action="Simpan akun"
    submit={() => mutate('/api/accounts', draft)}>
    <div className="cc-grid">
      <label>Alias<input required maxLength={100} {...field('alias')} /></label>
      <label>Username IG (opsional)<input maxLength={100} {...field('username')} /></label>
      <label>Email (opsional)<input type="email" {...field('email')} /></label>
      <label>Tanggal dibuat (opsional)<input type="date" {...field('createdDate')} /></label>
      <label>Profil (opsional)<input maxLength={150} {...field('profile')} /></label>
      <label>Server<select required {...field('serverId')}>
        <option value="">Pilih server</option>
        {servers.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
      </select></label>
    </div>
    <label>Catatan nonrahasia (opsional)<textarea rows={3} maxLength={4000} {...field('notes')} /></label>
    <p className="cc-hint">Pemetaan server hanya untuk dokumentasi. Proses tidak dipindahkan.</p>
  </Dialog>
}

const kinds = { instabox: 'Instabox', lightsail: 'Lightsail' }
const wakeWarning = 'Koneksi SSH dapat membangunkan VM Instabox yang dijeda.'

function ServerEditor({ server, close }: Close & { server?: Server }) {
  const [draft, setDraft] = useState<Server>(() => server ?? {
    id: crypto.randomUUID(), label: '', kind: 'instabox', alias: '', interval: 60, paused: true,
  })
  const [confirmWake, confirm] = useState(false)
  const [ticket, setTicket] = useState('')
  const [testing, setTesting] = useState(false)
  const [error, setError] = useState('')
  const revision = useRef(0)
  useEffect(() => {
    if (!ticket) return
    const timeout = window.setTimeout(() => {
      setTicket('')
      setError('Hasil uji kedaluwarsa. Uji koneksi kembali.')
    }, 300_000)
    return () => window.clearTimeout(timeout)
  }, [ticket])
  const needsConsent = draft.kind === 'instabox' && !confirmWake
  const changes = [
    ['Label', server?.label, draft.label], ['Kolektor', server && kinds[server.kind], kinds[draft.kind]],
    ['Alias SSH', server?.alias, draft.alias], ['Interval (detik)', server?.interval, draft.interval],
    ['Pemantauan', server && (server.paused ? 'Dijeda' : 'Terjadwal'), draft.paused ? 'Dijeda' : 'Terjadwal'],
  ].filter(([, before, after]) => before !== after)

  function edit(patch: Partial<Server>, consent = confirmWake) {
    revision.current++
    setDraft({ ...draft, ...patch })
    confirm(consent)
    setTicket('')
    setError('')
  }
  async function probe() {
    const version = revision.current
    setTesting(true)
    setTicket('')
    setError('')
    try {
      const result = await mutate<{ ticket: string }>('/api/servers/probe', { draft, confirmWake })
      if (version === revision.current) setTicket(result.ticket)
    } catch (err) {
      if (version === revision.current) setError(err instanceof Error ? err.message : 'Uji koneksi gagal.')
    } finally { setTesting(false) }
  }
  return <Dialog title={server ? 'Edit server' : 'Tambah server'} close={close} action="Terapkan"
    disabled={!ticket || needsConsent} submit={() => {
      setTicket('')
      return mutate('/api/servers/apply', { draft, confirmWake, ticket })
    }}>
    <div className="cc-grid">
      <label>Label server<input required value={draft.label} onChange={e => edit({ label: e.target.value })} /></label>
      <label>Jenis kolektor<select value={draft.kind} onChange={e => edit({ kind: e.target.value as Server['kind'] }, false)}>
        {Object.entries(kinds).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select></label>
      <label>Alias SSH lokal<input required value={draft.alias} onChange={e => edit({ alias: e.target.value }, false)} /></label>
      <label>Interval (detik)<input required type="number" min={30} max={900} value={draft.interval || ''}
        onChange={e => edit({ interval: Number(e.target.value) })} /></label>
    </div>
    <label className="cc-check"><input type="checkbox" checked={!draft.paused} onChange={e => edit({ paused: !e.target.checked })} />Aktifkan pemantauan berkala</label>
    <div className="cc-diff">
      <strong>Ringkasan perubahan</strong>
      {changes.length ? changes.map(([name, before, after]) => <div key={name}>{name}: <del>{before || '—'}</del> → {after || '—'}</div>) : <p>Tidak ada perubahan.</p>}
    </div>
    {draft.kind === 'instabox' && <label className="cc-check cc-warning"><input type="checkbox" checked={confirmWake}
      onChange={e => edit({}, e.target.checked)} />Saya mengerti. {wakeWarning}</label>}
    <div className="cc-row">
      <button type="button" className="btn" disabled={testing || needsConsent} onClick={e => {
        if (e.currentTarget.form?.reportValidity()) void probe()
      }}><Radio size={15} />{testing ? 'Menguji…' : 'Uji koneksi'}</button>
      <span role="status" className={ticket ? 'cc-success' : 'cc-hint'}>{ticket ? 'Koneksi berhasil. Berlaku 5 menit.' : 'Uji koneksi sebelum menerapkan.'}</span>
    </div>
    {error && <p role="alert">{error}</p>}
  </Dialog>
}

function Remove({ item, close }: Close & { item: Account | Server }) {
  const server = 'label' in item
  return <Dialog title={`Hapus ${server ? item.label : item.alias}?`} close={close} action="Hapus" destructive
    submit={() => mutate(`/api/${server ? 'servers' : 'accounts'}/${encodeURIComponent(item.id)}`, undefined, 'DELETE')}>
    <p>Hanya catatan lokal yang dihapus. {server ? 'VM' : 'Akun Instagram'} tidak akan dihapus.</p>
  </Dialog>
}

export function ServerRows({ data, compact = false }: { data: Snapshot; compact?: boolean }) {
  const edit=useMember().role!=='viewer'
  const [choice, choose] = useState<{ action: 'edit' | 'remove' | 'pause' | 'rollback' | 'poll'; server: Server }>()
  const close = () => choose(undefined)
  const actions = { pause: 'Jeda', rollback: 'Pulihkan konfigurasi', poll: choice?.server.paused ? 'Mulai pemantauan' : 'Cek sekarang' }
  return <>
    {data.servers.map(server => {
      const { id, label, alias, paused, interval, kind } = server
      const count = data.accounts.filter(a => a.serverId === id).length
      const health = data.health[id]
      const ssh = health?.connected == null ? 'Belum diketahui' : !health.connected ? 'Gagal' : health.stale ? 'Data lama' : 'Terhubung'
      return <div className="cc-item" key={id}>
        <div className="cc-identity"><ServerIcon size={18} /><div><strong>{label}</strong>
          <p className="cc-hint">{kinds[kind]}{edit && ` · ${alias || 'Alias SSH belum diatur'}`}</p></div></div>
        <div>{paused ? 'Dijeda' : 'Terjadwal'} · {interval} detik<p className="cc-hint">SSH: {ssh}</p></div>
        {edit && <div className="cc-actions">
          {!compact && <button className="btn" disabled={!alias} aria-label={`${paused?'Mulai pemantauan':'Cek sekarang'} ${label}`} onClick={() => choose({ action: 'poll', server })}><Radio size={15} />{paused?'Mulai pemantauan':'Cek sekarang'}</button>}
          {!paused && <button className="btn" aria-label={`Jeda ${label}`} onClick={() => choose({ action: 'pause', server })}><Pause size={15} />Jeda</button>}
          <button className="btn" aria-label={`Edit server ${label}`} onClick={() => choose({ action: 'edit', server })}><Pencil size={15} />Edit</button>
          {!compact && <>
            <button className="btn" title={actions.rollback} aria-label={`${actions.rollback} ${label}`} onClick={() => choose({ action: 'rollback', server })}><RotateCcw size={15} /></button>
            <button className="btn" disabled={!!count} aria-label={`Hapus server ${label}`} onClick={() => choose({ action: 'remove', server })}><Trash2 size={15} /></button>
          </>}
        </div>}
        {edit && !compact && count > 0 && <p className="cc-hint cc-wide">Digunakan oleh {count} akun. Ubah pemetaan sebelum menghapus server.</p>}
      </div>
    })}
    {!data.servers.length && <p className="cc-empty">Belum ada server.</p>}
    {choice && (choice.action === 'edit' ? <ServerEditor server={choice.server} close={close} />
      : choice.action === 'remove' ? <Remove item={choice.server} close={close} />
      : <Dialog title={`${actions[choice.action]} · ${choice.server.label}`} action={actions[choice.action]} close={close}
        submit={() => mutate(`/api/servers/${choice.action}`, { id: choice.server.id,
          ...(choice.action === 'poll' && { confirmWake: choice.server.kind === 'instabox' }) })}>
        {choice.action === 'pause' ? <p>Hentikan pemeriksaan berkala tanpa menghentikan VM?</p>
          : choice.action === 'rollback' ? <p>Kembali ke konfigurasi terakhir yang berhasil? Pemantauan akan dijeda.</p>
          : <><p>{choice.server.paused ? `Periksa melalui SSH sekarang dan setiap ${choice.server.interval} detik sampai dijeda atau dashboard ditutup?` : 'Periksa server melalui SSH sekarang?'}</p>{choice.server.kind === 'instabox' && <p className="cc-warning">{wakeWarning}</p>}</>}
      </Dialog>)}
  </>
}

export default function Inventory({ data, mode }: { data: Snapshot; mode: 'accounts' | 'servers' }) {
  const member=useMember()
  const editable=member.role!=='viewer'
  const [query, search] = useState('')
  const [adding, add] = useState(false)
  const [editing, edit] = useState<Account>()
  const [deleting, remove] = useState<Account>()
  const accounts = mode === 'accounts'
  const labels = new Map(data.servers.map(s => [s.id, s.label]))
  const filtered = data.accounts.filter(a => [a.alias, a.email, a.username, a.profile, labels.get(a.serverId), a.notes]
    .join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return <div className="cc-stack">
    <div className="cc-row">
      {accounts ? <search className="cc-search"><Search size={16} /><input type="search" aria-label="Cari akun" placeholder="Cari akun, profil, atau server" value={query} onChange={e => search(e.target.value)} /></search>
        : <p className="cc-hint">Pemantauan melalui SSH hanya membaca data VM.</p>}
      {editable&&<button className="btn primary" disabled={accounts && !data.servers.length} onClick={() => add(true)}><Plus size={16} />Tambah {accounts ? 'akun' : 'server'}</button>}
    </div>
    <div className={`inventoryCards ${accounts ? 'accountCards' : 'serverCards'}`}>
      {!accounts ? <ServerRows data={data} /> : filtered.length ? filtered.map(a => <div className="cc-item cc-account" key={a.id}>
        <div className="cc-identity"><span aria-hidden className={`avatar tone${data.accounts.indexOf(a)%3}`}>{a.alias.slice(0,2).toUpperCase()}</span><div><strong>{a.alias}</strong><p className="cc-hint">{a.username && `@${a.username}`}</p></div></div>
        <div>{labels.get(a.serverId) || '—'}{editable&&<p className="cc-hint">Profil: {a.profile || '—'}</p>}</div>
        {editable&&<><div>{a.email || 'Tanpa email'}<p className="cc-hint">Dibuat: {a.createdDate || '—'}</p></div>
        <div className="cc-actions">
          <button className="btn" aria-label={`Edit akun ${a.alias}`} onClick={() => edit(a)}><Pencil size={15} />Edit</button>
          <button className="btn" aria-label={`Hapus akun ${a.alias}`} onClick={() => remove(a)}><Trash2 size={15} /></button>
        </div></>}
        {authorize(member,'GET','/saldo')&&<AccountBalance id={a.id}/>}
        {a.notes && <p className="cc-hint cc-wide">{a.notes}</p>}
      </div>) : <p className="cc-empty">{!data.servers.length ? 'Tambahkan server terlebih dahulu.' : query ? 'Tidak ada akun yang cocok.' : 'Belum ada akun.'}</p>}
    </div>
    {accounts && (adding || editing) && <AccountEditor servers={data.servers} account={editing} close={() => { add(false); edit(undefined) }} />}
    {accounts && deleting && <Remove item={deleting} close={() => remove(undefined)} />}
    {!accounts && adding && <ServerEditor close={() => add(false)} />}
  </div>
}
