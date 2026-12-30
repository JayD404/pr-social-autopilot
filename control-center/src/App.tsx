import { lazy, Suspense, useEffect, useState } from 'react'
import {
  Activity as Pulse,
  Bell,
  Boxes,
  ChevronRight,
  LayoutDashboard,
  Menu,
  Monitor,
  Radio,
  Server,
  Settings2,
  SquareTerminal,
  Users,
  X,
  Wallet,
  ChartNoAxesCombined,
  ArrowUpRight,
  BookOpen,
} from 'lucide-react'
import { useSnapshot } from './api.ts'
import Overview from './Overview.tsx'
import Alerts from './Alerts.tsx'
import Inventory from './Inventory.tsx'
import Settings from './Settings.tsx'
import { Finance } from './finance/Finance.tsx'

const Activity = lazy(() => import('./Activity.tsx'))
const pages = {
  overview: ['Ringkasan', LayoutDashboard],
  accounts: ['Akun', Users],
  servers: ['Server', Server],
  activity: ['Aktivitas', Pulse],
  logs: ['Log', SquareTerminal],
  alerts: ['Peringatan', Bell],
  earnings: ['Penghasilan', ChartNoAxesCombined],
  wallet: ['Wallet', Wallet],
  withdrawals: ['Withdrawal', ArrowUpRight],
  reports: ['Laporan', BookOpen],
  settings: ['Pengaturan', Settings2],
} as const
type Page = keyof typeof pages
function route() {
  const [key, query] = location.hash.slice(1).split('?')
  return {
    page: Object.hasOwn(pages, key) ? (key as Page) : ('overview' as const),
    query: new URLSearchParams(query),
  }
}

export default function App() {
  const [{ page, query }, setRoute] = useState(route)
  const [menu, setMenu] = useState(false)
  const { data, connected } = useSnapshot()
  const unread = data?.alerts.filter((a) => !a.read).length ?? 0
  useEffect(() => {
    const change = () => {
      setRoute(route())
      setMenu(false)
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  useEffect(() => {
    document.title = `${pages[page][0]} · PR.SOCIAL`
  }, [page])
  return (
    <div className="shell">
      <aside className={menu ? 'rail expanded' : 'rail'}>
        <div className="brand">
          <Boxes size={29} color="var(--green)" />
          PR.SOCIAL
          <button
            className="mobile"
            aria-label="Menu"
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          >
            {menu ? <X /> : <Menu />}
          </button>
        </div>
        <nav aria-label="Utama">
          {(Object.keys(pages) as Page[]).map((key) => {
            const [label, Icon] = pages[key]
            return (
              <a
                href={`#${key}`}
                key={key}
                aria-current={key === page ? 'page' : undefined}
                onClick={() => setMenu(false)}
              >
                <Icon size={17} />
                {label}
                {key === 'alerts' && unread > 0 && <b>{unread}</b>}
              </a>
            )
          })}
        </nav>
        <div className="railFoot">
          <Monitor size={18} />
          <div>
            Workspace lokal<small>{location.host}</small>
          </div>
        </div>
      </aside>
      <div className="stage">
        <header className="crumb">
          <span>Control Center</span>
          <ChevronRight size={14} />
          {pages[page][0]}
          <span className={connected ? 'linkState online' : 'linkState'}>
            <Radio size={15} />
            {connected ? 'Lokal terhubung' : 'Menghubungkan…'}
          </span>
          <a href="#alerts" aria-label={`Peringatan: ${unread} belum dibaca`}>
            <Bell size={17} />
            {unread > 0 && <i />}
          </a>
        </header>
        <main>
          {!data ? (
            <p role="status">Menghubungkan ke layanan lokal…</p>
          ) : (
            <>
              {!connected && (
                <p role="status" className="notice">
                  Menunggu koneksi lokal. Data mungkin sudah berubah.
                </p>
              )}
              {page !== 'overview' && <h1>{pages[page][0]}</h1>}
              {page === 'overview' ? (
                <Overview data={data}>
                  <Finance page={page} data={data} />
                </Overview>
              ) : (
                !['servers', 'logs', 'activity'].includes(page) && <Finance page={page} data={data} />
              )}
              {(page === 'accounts' || page === 'servers') && (
                <Inventory key={page} mode={page} data={data} />
              )}
              {(page === 'activity' || page === 'logs') && (
                <Suspense fallback={<p>Memuat tampilan…</p>}>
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
            </>
          )}
        </main>
      </div>
    </div>
  )
}
