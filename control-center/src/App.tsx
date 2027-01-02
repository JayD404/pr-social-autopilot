import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import {
  Activity as Pulse,
  Bell,
  LayoutDashboard,
  Menu,
  Pause,
  Play,
  Radio,
  Server,
  Settings2,
  SquareTerminal,
  Users,
  X,
  Wallet,
  ArrowDownToLine, ChartNoAxesCombined,
} from 'lucide-react'
import { useSnapshot } from './api.ts'
import Overview from './Overview.tsx'
import Alerts from './Alerts.tsx'
import Inventory from './Inventory.tsx'
import Settings from './Settings.tsx'
import Balances, { BalanceSummary } from './Balances.tsx'
import { BalanceContext, useBalancePreview } from './balancePreview.ts'
import { SignalField } from './SignalField.tsx'
import Skeleton from './Skeleton.tsx'
import './motion.css'
import './finish.css'
import { pagePaths } from '../shared/pages.ts'
import {authorize} from '../shared/access.ts'
import {useMember} from './member.ts'
import Directory from './Users.tsx'
import {UserCog} from 'lucide-react'

const Activity = lazy(() => import('./Activity.tsx'))
const Cash = lazy(() => import('./Cash.tsx'))
const local = ['localhost', '127.0.0.1'].includes(location.hostname)
const pages = {
  overview: ['Ringkasan', LayoutDashboard],
  accounts: ['Akun', Users],
  servers: ['Server', Server],
  activity: ['Aktivitas', Pulse],
  logs: ['Log', SquareTerminal],
  saldo: ['Saldo', Wallet],
  withdrawals: ['Withdrawal', ArrowDownToLine],
  reports: ['Laporan', ChartNoAxesCombined],
  alerts: ['Peringatan', Bell],
  settings: ['Pengaturan', Settings2],
  users: ['Pengguna',UserCog],
} as const
type Page = keyof typeof pagePaths
const pageKeys = Object.keys(pagePaths) as Page[]
function migrateBookmark() {
  const [key, search] = location.hash.slice(1).split('?')
  if (Object.hasOwn(pagePaths, key)) {
    history.replaceState(null, '', pagePaths[key as Page] + (search ? `?${search}` : ''))
  }
}
migrateBookmark()
function route() {
  const path = location.pathname.replace(/\/$/, '') || '/'
  return {
    page: pageKeys.find(key => pagePaths[key] === path) ?? 'overview',
    query: new URLSearchParams(location.search),
  }
}

export default function App({profile}:{profile?:React.ReactNode}) {
  const member=useMember()
  const allowed=(key:Page)=>authorize(member,'GET',pagePaths[key])
  const motionKey=`panel-motion:${member.id}`
  const [{ page, query }, setRoute] = useState(route)
  const [menu, setMenu] = useState(false)
  const [motion, setMotion] = useState(() => localStorage.getItem(motionKey) !== 'off')
  const content = useRef<HTMLElement>(null)
  useEffect(() => {
    const main = content.current
    if (!motion || !main) return
    const enabled = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)')
    let frame = 0
    function tilt(e: PointerEvent) {
      if (!enabled.matches || e.pointerType === 'touch' || !(e.target instanceof Element)) return
      const card = e.target.closest<HTMLElement>('.panel, .balStats > div, .cashFilters, .ops-health section, .machine, .inventoryCards > .cc-item, .walletCards > section, .summaryTiles a:first-child')
      if (!card) return
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const rect = card.getBoundingClientRect()
        const x = (e.clientX - rect.left) / rect.width - .5
        const y = (e.clientY - rect.top) / rect.height - .5
        // Project the pointer onto the closest edge, even on tall panels.
        const side = (.5 - Math.abs(x)) * rect.width < (.5 - Math.abs(y)) * rect.height
        card.style.setProperty('--edge-x', side ? (x < 0 ? '0%' : '100%') : `${(x + .5) * 100}%`)
        card.style.setProperty('--edge-y', side ? `${(y + .5) * 100}%` : (y < 0 ? '0%' : '100%'))
        if (!card.matches('.machine, .inventoryCards > .cc-item, .walletCards > section, .summaryTiles a:first-child')) return
        card.style.setProperty('--pitch', `${-y * 5}deg`)
        card.style.setProperty('--yaw', `${x * 5}deg`)
        card.style.setProperty('--light-x', `${(x + .5) * 100}%`)
        card.style.setProperty('--light-y', `${(y + .5) * 100}%`)
      })
    }
    main.addEventListener('pointermove', tilt)
    return () => {
      main.removeEventListener('pointermove', tilt)
      cancelAnimationFrame(frame)
    }
  }, [motion])
  const { data, connected } = useSnapshot()
  const balances = useBalancePreview(data ?? undefined)
  const unread = [...(data?.alerts ?? []), ...balances.alerts].filter(a => !a.read).length
  useEffect(() => {
    if (!motion || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const transition = content.current?.animate(
      [{ opacity: 0.45, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
      { duration: 320, easing: 'ease-out' },
    )
    return () => transition?.cancel()
  }, [page, motion])
  useEffect(() => {
    const change = () => {
      migrateBookmark()
      setRoute(route())
      setMenu(false)
      window.scrollTo(0, 0)
    }
    const navigate = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
      const link = e.target instanceof Element && e.target.closest('a[href]')
      if (!(link instanceof HTMLAnchorElement) || link.target || link.hasAttribute('download')) return
      if (link.origin !== location.origin || link.hash || !pageKeys.some(key => pagePaths[key] === link.pathname)) return
      e.preventDefault()
      if (location.href !== link.href) history.pushState(null, '', link.href)
      change()
    }
    document.addEventListener('click', navigate)
    window.addEventListener('popstate', change)
    window.addEventListener('hashchange', change)
    return () => {
      document.removeEventListener('click', navigate)
      window.removeEventListener('popstate', change)
      window.removeEventListener('hashchange', change)
    }
  }, [])
  useEffect(() => {
    document.title = `${pages[page][0]} · PR.SOCIAL`
  }, [page])
  return (
    <div className="shell" data-motion={motion ? 'on' : 'off'}>
      <SignalField motion={motion} />
      <header className="topbar" onKeyDown={e => { if(e.key === 'Escape') setMenu(false) }}>
        <div className="barInner">
          <a href="/" className="wordmark" onClick={() => setMenu(false)}>
            <svg viewBox="0 0 36 32" width="34" height="32" fill="var(--green)" aria-hidden="true">
              <path d="M0 28 12 4h7L7 28zM11 28 23 4h7L18 28zM22 28l9-18 4 8-5 10z"/>
            </svg>
            <span className="silkText">PR.SOCIAL</span>
          </a>
          <button className="navToggle" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            {menu ? <X /> : <Menu />}
          </button>
          <nav aria-label="Utama" className={menu ? 'expanded' : ''}>
            {pageKeys.filter(allowed).map(key => {
              const [label, Icon] = pages[key]
              return <a key={key} href={pagePaths[key]} aria-current={key === page ? 'page' : undefined}
                onClick={() => setMenu(false)} title={label} aria-label={key === 'alerts' ? `Peringatan: ${unread} belum dibaca` : label}>
                <Icon size={18} /><span>{label}</span>
                {key === 'alerts' && unread > 0 && <b>{unread}</b>}
              </a>
            })}
          </nav>
          <span className={connected ? 'linkState online' : 'linkState'}>
            <Radio size={15} />
            {connected ? (member.role==='viewer'?'Viewer · hanya baca':local ? 'Lokal terhubung' : 'Panel terhubung') : 'Menghubungkan…'}
          </span>
          <button className="motionSwitch" title={motion ? 'Jeda animasi' : 'Aktifkan animasi'}
            aria-label={motion ? 'Jeda animasi' : 'Aktifkan animasi'} onClick={() => {
              localStorage.setItem(motionKey, motion ? 'off' : 'on')
              setMotion(!motion)
            }}>
            {motion ? <Pause size={15}/> : <Play size={15}/>}
          </button>
          {profile}
        </div>
      </header>
        <main ref={content} data-page={page}>
          {!allowed(page) ? <p role="alert">Akses halaman ini tidak diberikan. <a href="/">Kembali ke Ringkasan</a></p> : !data ? (
            <Skeleton label="Menghubungkan ke panel…" count={3} />
          ) : (
            <BalanceContext.Provider value={balances}>
              {!connected && (
                <p role="status" className="notice">
                  Menunggu koneksi panel. Data mungkin sudah berubah.
                </p>
              )}
              {page !== 'overview' && <h1 key={`title:${page}`}><span className="pageHue">{pages[page][0]}</span></h1>}
              {page === 'overview' && <Overview data={data}>{allowed('saldo') && <BalanceSummary zone={data.preferences.timezone} />}</Overview>}
              {page === 'users' && <Directory/>}
              {(page === 'withdrawals' || page === 'reports') && <Suspense fallback={<Skeleton label="Memuat catatan…" />}>
                <Cash key={page} zone={data.preferences.timezone} report={page==='reports'}/>
              </Suspense>}
              {page === 'saldo' && <Balances key={query.toString()} zone={data.preferences.timezone} accountId={query.get('account') ?? undefined} />}
              {(page === 'accounts' || page === 'servers') && (
                <Inventory key={page} mode={page} data={data} />
              )}
              {(page === 'activity' || page === 'logs') && (
                <Suspense fallback={<Skeleton label="Memuat tampilan…" />}>
                  <Activity
                    key={page + query.toString()}
                    mode={page}
                    data={data}
                    accountId={query.get('account') ?? undefined}
                    serverId={query.get('server') ?? undefined}
                  />
                </Suspense>
              )}
              {page === 'settings' && <Settings data={data} />}
              {page === 'alerts' && <Alerts data={data} />}
            </BalanceContext.Provider>
          )}
        </main>
    </div>
  )
}
