import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, GripVertical, SlidersHorizontal } from 'lucide-react'
import './widgets.css'

type Widgets = Record<string, { title: string; content: ReactNode }>
type Slot = { id: string; visible: boolean; width: 'full' | 'half' }
import {useMember} from './member.ts'

function defaults(ids: string[]): Slot[] {
  return ids.map(id => ({
    id,
    visible: true,
    width: id === 'chart' || id === 'accounts' ? 'half' : 'full',
  }))
}

function normalize(value: unknown, ids: string[]): Slot[] {
  if (!Array.isArray(value)) return defaults(ids)
  const remaining = new Set(ids)
  const slots: Slot[] = []
  for (const item of value) {
    if (!item || typeof item.visible !== 'boolean' ||
        (item.width !== 'full' && item.width !== 'half') || !remaining.delete(item.id)) continue
    slots.push({ id: item.id, visible: item.visible, width: item.width })
  }
  slots.push(...defaults([...remaining]))
  return slots.some(slot => slot.visible) ? slots : defaults(ids)
}

function restore(ids: string[],storageKey:string) {
  try {
    return normalize(JSON.parse(localStorage.getItem(storageKey) ?? 'null'), ids)
  } catch {
    return defaults(ids)
  }
}

export default function WidgetLayout({ widgets }: { widgets: Widgets }) {
  const ids = Object.keys(widgets)
  const storageKey='panel-layout-v1:'+useMember().id
  const [saved, setSaved] = useState(() => restore(ids,storageKey))
  const slots = normalize(saved, ids)
  const visibleCount = slots.filter(slot => slot.visible).length
  const [editing, setEditing] = useState(false)
  const [temporary, setTemporary] = useState(false)
  const [message, setMessage] = useState('')
  const [drag, setDrag] = useState<{ pointer: number; from: number; to: number } | null>(null)
  const movedButton = useRef<HTMLButtonElement | null>(null)

  useLayoutEffect(() => {
    movedButton.current?.focus()
    movedButton.current = null
  }, [saved])

  function save(next: Slot[], announcement = '', reset = false) {
    setSaved(next)
    setMessage(announcement)
    setDrag(null)
    try {
      if (reset) localStorage.removeItem(storageKey)
      else localStorage.setItem(storageKey, JSON.stringify(next))
      setTemporary(false)
    } catch {
      setTemporary(true)
    }
  }

  function move(from: number, to: number, button?: HTMLButtonElement) {
    setDrag(null)
    if (from === to || !slots[from] || !slots[to]) return
    const next = slots.slice()
    const [item] = next.splice(from, 1)
    next.splice(to, 0, item)
    movedButton.current = button ?? null
    save(next, `${widgets[item.id].title} di posisi ${to + 1} dari ${slots.length}.`)
  }

  function preset(operational: boolean) {
    const order = operational ? ['operations', 'servers', 'accounts', 'chart', 'finance'] : ids
    const next = normalize(defaults(order), ids).map(slot => ({
      ...slot,
      visible: operational ? slot.id !== 'finance' : slot.id !== 'operations',
    }))
    save(normalize(next, ids), `Preset ${operational ? 'Operasional' : 'Ringkasan'} diterapkan.`)
  }

  // Only rebalance the chart and roster when they share a row of visible widgets.
  let pending: string | undefined
  let paired = false
  for (const slot of slots) {
    if (!slot.visible) continue
    if (slot.width === 'full') pending = undefined
    else if (!pending) pending = slot.id
    else {
      paired = (pending === 'chart' && slot.id === 'accounts') || (pending === 'accounts' && slot.id === 'chart')
      if (paired) break
      pending = undefined
    }
  }
  return <div className="widgetLayout">
    <div className="widgetTools">
      <button type="button" className="btn" aria-expanded={editing} onClick={() => {
        setEditing(!editing)
        setDrag(null)
      }}><SlidersHorizontal size={16} /> Atur widget</button>
      <button type="button" className="btn" onClick={() => save(defaults(ids), 'Tata letak direset.', true)}>Reset tata letak</button>
    </div>
    {temporary && <small role="alert">Perubahan hanya berlaku sementara. Penyimpanan browser tidak tersedia.</small>}
    <span className="sr-only" role="status">{message}</span>
    {editing && <div className="widgetEditor panel" onKeyDown={event => {
      if (event.key === 'Escape' && drag) {
        setDrag(null)
        setMessage('Pemindahan dibatalkan.')
      }
    }}>
      <div className="widgetTools">
        <strong>Preset</strong>
        <button type="button" className="btn" onClick={() => preset(false)}>Ringkasan</button>
        <button type="button" className="btn" onClick={() => preset(true)}>Operasional</button>
      </div>
      <small>Seret atau gunakan panah untuk mengurutkan. Minimal satu widget harus tampil.</small>
      <ol aria-label="Urutan widget">
        {slots.map((slot, index) => {
          const { id, visible, width } = slot
          const title = widgets[id].title
          const update = (changes: Partial<Pick<Slot, 'visible' | 'width'>>) =>
            save(slots.map(item => item.id === id ? { ...item, ...changes } : item))
          return <li key={id} data-drop={drag?.to === index && drag.from !== index ? (drag.from < index ? 'after' : 'before') : undefined}>
            <span className="widgetGrip" title={`Seret ${title}`} aria-hidden="true"
              onPointerDown={event => {
                if (drag || !event.isPrimary || event.button !== 0) return
                event.currentTarget.closest('li')?.querySelector('button')?.focus({ preventScroll: true })
                event.currentTarget.setPointerCapture(event.pointerId)
                setDrag({ pointer: event.pointerId, from: index, to: index })
              }}
              onPointerMove={event => {
                if (drag?.pointer !== event.pointerId) return
                const list = event.currentTarget.closest('ol')!
                const to = Array.from(list.children).filter((row, position) => {
                  const rect = row.getBoundingClientRect()
                  const middle = rect.top + rect.height / 2
                  return position < index ? event.clientY > middle : position > index && event.clientY >= middle
                }).length
                if (to !== drag.to) setDrag({ ...drag, to })
              }}
              onPointerUp={event => { if (drag?.pointer === event.pointerId) move(drag.from, drag.to) }}
              onLostPointerCapture={event => { if (drag?.pointer === event.pointerId) setDrag(null) }}
            ><GripVertical size={18} /></span>
            <label><input type="checkbox" checked={visible} disabled={visible && visibleCount === 1}
              onChange={() => update({ visible: !visible })} />{title}</label>
            <div className="widgetTools">
              <select aria-label={`Lebar ${title}`} value={width}
                onChange={event => update({ width: event.target.value === 'half' ? 'half' : 'full' })}>
                <option value="full">Penuh</option>
                <option value="half">Setengah</option>
              </select>
              <button type="button" className="btn" aria-label={`Naikkan ${title}`} aria-disabled={index === 0}
                onClick={event => move(index, index - 1, event.currentTarget)}><ArrowUp size={16} /></button>
              <button type="button" className="btn" aria-label={`Turunkan ${title}`} aria-disabled={index === slots.length - 1}
                onClick={event => move(index, index + 1, event.currentTarget)}><ArrowDown size={16} /></button>
            </div>
          </li>
        })}
      </ol>
    </div>}
    <div className="widgetGrid" data-paired={paired}>
      {slots.map(({ id, visible, width }) => <div key={id} data-widget={id} data-width={width} hidden={!visible}>
        {widgets[id].content}
      </div>)}
    </div>
  </div>
}
