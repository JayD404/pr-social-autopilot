import type { Row } from '../../shared/finance'

export type Candidate = {
  kind: Row['kind']
  fields: Record<string, string>
  uncertain: string[]
  profile?: string
}
export type Line = {
  text: string
  confidence: number
  bbox: { x0: number; x1: number; y0: number; y1: number }
  words?: { confidence: number }[]
}

const labels = {
  'my tasks': {
    'all tasks': 'total',
    all: 'total',
    'total tasks': 'total',
    total: 'total',
    'in progress': 'inProgress',
    'on review': 'onReview',
    rejected: 'rejected',
    paid: 'paid',
  },
  wallet: {
    balance: 'balance',
    'available balance': 'balance',
    'in payout': 'inPayout',
    'paid out': 'paidOut',
    'total paid out': 'paidOut',
    'payout count': 'payoutCount',
    payouts: 'payoutCount',
    payments: 'payoutCount',
    'total earned': 'earned',
    earned: 'earned',
  },
  profile: {
    approved: 'approved',
    'approved tasks': 'approved',
    'tasks approved': 'approved',
    'approval rate': 'approvalRate',
    streak: 'streak',
    'current streak': 'streak',
    progress: 'progress',
    goal: 'goal',
    badge: 'badge',
    trusted: 'trusted',
    'trusted status': 'trusted',
  },
} as const
type Section = keyof typeof labels
const periods = /^(today(?:'s earnings)?|(?:last )?30 days|all time)\b/i
const network = /^(Instagram|TikTok|Facebook|YouTube|Telegram|Twitter|X|Threads|VK)$/i
const method = /^(PayPal|Payeer|USDT|TRC20|BEP20|BTC|LTC|TON|Binance|PerfectMoney)$/i
const money = /^-?\$?\d[\d.,]*$/
const datePattern = /^(\d{4}-\d{2}-\d{2}|today|yesterday|[A-Za-z]{3} \d{1,2}(?:,? \d{4})?)\b/i

function parseDate(raw: string, reference: string) {
  if (/^today$/i.test(raw)) return reference
  if (/^yesterday$/i.test(raw)) {
    const time = Date.parse(reference + 'T00:00:00Z')
    return Number.isNaN(time) ? '' : new Date(time - 86400000).toISOString().slice(0, 10)
  }
  if (/^\d{4}-/.test(raw)) return raw
  const [, month, day, year] = raw.match(/^(\w+) (\d+),? (\d{4})$/) ?? []
  const index = 'jan feb mar apr may jun jul aug sep oct nov dec'
    .split(' ')
    .indexOf(month?.toLowerCase())
  return index < 0 ? '' : `${year}-${String(index + 1).padStart(2, '0')}-${day.padStart(2, '0')}`
}

// A value in a separate OCR block must be aligned with its label, not just next in reading order.
function adjacent(a: Line, b: Line) {
  const x = a.bbox,
    y = b.bbox,
    h = Math.max(x.y1 - x.y0, y.y1 - y.y0)
  return (
    (Math.abs(x.y0 - y.y0) < h / 2 && y.x0 >= x.x1 && y.x0 - x.x1 < 12 * h) ||
    (y.y0 >= x.y1 && y.y0 - x.y1 < 2 * h && y.x0 < x.x1 && y.x1 > x.x0)
  )
}

export function markConflicts(rows: Candidate[]) {
  const seen = new Map<string, Candidate>()
  for (const c of rows) {
    if (c.kind !== 'stat' && c.kind !== 'day') continue
    const key = JSON.stringify([c.profile, c.kind, c.fields.field, c.fields.network, c.fields.date])
    const field = c.kind === 'stat' ? 'value' : 'amount'
    const prev = seen.get(key)
    if (prev && (prev.fields[field] !== c.fields[field] || prev.uncertain.includes(field))) {
      for (const row of [prev, c]) if (!row.uncertain.includes(field)) row.uncertain.push(field)
    }
    seen.set(key, c)
  }
  return rows
}

export function extract(
  input: Line[],
  reference: string,
  width = Infinity,
  height = Infinity,
): Candidate[] {
  const rows: Candidate[] = []
  const lines = input
    .map((l) => ({ ...l, text: l.text.trim().replace(/\s+/g, ' ').replace(/−/g, '-') }))
    .sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0)
  const profile = lines
    .map((l) => /^(?:username|profile|account)[: ]+@?([\w.-]{1,64})$/i.exec(l.text)?.[1])
    .find(Boolean)
  let section: Section | undefined
  let table = ''
  let tableReview = false
  const risky = (l: Line) =>
    !(l.confidence >= 85) ||
    l.words?.some((w) => w.confidence < 85) ||
    l.bbox.x0 <= 1 ||
    l.bbox.y0 <= 1 ||
    l.bbox.x1 >= width - 1 ||
    l.bbox.y1 >= height - 1

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    let text = line.text
      .replace(/:\s*/g, ' ')
      .replace(/\$ +(?=\d)/g, '$')
      .trim()
    const title =
      /^(my tasks|wallet|profile)(?: @[\w.-]+)?$/i.exec(text)?.[1] ??
      (/^profile [\w.-]+$/i.test(text) ? 'profile' : undefined)
    if (title) {
      section = title.toLowerCase() as Section
      table = ''
      continue
    }
    if (!section) continue
    if (/^(task list|recent tasks|tasks history|task history|security|contacts?)$/i.test(text)) {
      section = undefined
      continue
    }
    let review = !!risky(line)
    const next = lines[i + 1]
    if (
      next &&
      adjacent(line, next) &&
      /^-?\$?\d[\d.,]*%?$/.test(next.text) &&
      (Object.hasOwn(labels[section], text.toLowerCase()) || periods.exec(text)?.[0] === text)
    ) {
      text += ' ' + next.text
      review ||= !!risky(next)
      i++
    }
    function add(
      kind: Candidate['kind'],
      fields: Candidate['fields'],
      numeric: string[],
      flags: string[] = [],
    ) {
      const uncertain = new Set(flags)
      for (const k of numeric) {
        const raw = fields[k].replace('$', '').replace('%', '')
        if (
          !/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,6})?$/.test(raw) ||
          (fields[k].includes('$') && raw.includes(',') && !raw.includes('.'))
        )
          uncertain.add(k)
        fields[k] = uncertain.has(k) ? raw : raw.replaceAll(',', '')
      }
      if ('date' in fields && !fields.date) uncertain.add('date')
      if (review) for (const k of Object.keys(fields)) if (k !== 'field') uncertain.add(k)
      rows.push({ kind, fields, uncertain: [...uncertain], ...(profile ? { profile } : {}) })
    }
    const stat = (field: string, value: string) => add('stat', { field, value }, ['value'])
    const lower = text.toLowerCase()
    if (
      [
        'date amount method destination status',
        'network handle followers tasks status',
        'method minimum destination',
      ].includes(lower)
    ) {
      table = lower
      tableReview = review
      continue
    }
    const parts = text.split(' ')
    const [a, b, c, d, e] = parts
    if (
      section === 'wallet' &&
      table.startsWith('date ') &&
      parts.length === 5 &&
      /^(\d{4}-\d{2}-\d{2}|today|yesterday)$/i.test(a) &&
      money.test(b) &&
      method.test(c) &&
      /^(Pending|Paid|Rejected)$/i.test(e)
    ) {
      review ||= tableReview
      add(
        'withdrawal',
        {
          date: parseDate(a, reference),
          amount: b,
          method: c,
          masked: '****',
          status: e[0].toUpperCase() + e.slice(1).toLowerCase(),
        },
        ['amount'],
      )
      continue
    }
    if (
      section === 'wallet' &&
      table.startsWith('method ') &&
      parts.length === 3 &&
      method.test(a) &&
      money.test(b)
    ) {
      review ||= tableReview
      add('method', { method: a, minimum: b, masked: '****' }, ['minimum'])
      continue
    }
    if (
      section === 'profile' &&
      table.startsWith('network ') &&
      parts.length === 5 &&
      network.test(a) &&
      /^@?[\w.-]{1,64}$/.test(b) &&
      /^\d[\d,]*$/.test(c) &&
      /^\d[\d,]*$/.test(d) &&
      /^(Active|Inactive|Linked|Disabled|Pending)$/i.test(e)
    ) {
      review ||= tableReview
      add('linked', { network: a, handle: b, followers: c, tasks: d, status: e }, ['followers', 'tasks'])
      continue
    }
    if (section === 'wallet') {
      const when = text.match(datePattern)?.[1]
      const entry = text
        .slice(when?.length ?? 0)
        .trim()
        .match(/^(Earned|Counting|Refund|Adjustment) (-?\$[\d.,]+)$/i)
      if (entry && (when || !/^earned$/i.test(entry[1]))) {
        const date = when ? parseDate(when, reference) : reference
        if (/^(refund|adjustment)$/i.test(entry[1]))
          add('adjustment', { date, amount: entry[2] }, ['amount'], ['ref'])
        else
          add('day', { date, amount: entry[2], provisional: String(/^counting$/i.test(entry[1])) }, [
            'amount',
          ])
        continue
      }
    }
    if (section === 'my tasks') {
      const period = text.match(periods)?.[1]
      if (period) {
        const key = /^today/i.test(period) ? 'today' : /30/.test(period) ? 'month' : 'allTime'
        const values = text
          .slice(period.length)
          .trim()
          .replace(/\btasks?\b/gi, '')
          .trim()
          .split(/\s+/)
        if (values.length > 2 || !values.every((v) => money.test(v))) continue
        for (const v of values) {
          if (!v.includes('$')) stat(key + 'Tasks', v)
          else if (key === 'today')
            add('day', { date: reference, amount: v, provisional: 'true' }, ['amount'])
          else stat(key, v)
        }
        continue
      }
      if (network.test(a) && /^earned$/i.test(b) && parts.length === 3 && money.test(c)) {
        add('stat', { field: 'networkEarned', network: a, value: c }, ['value'])
        continue
      }
    }
    const progress = section === 'profile' && /^progress (\d[\d,]*)\s*\/\s*(\d[\d,]*)$/i.exec(text)
    if (progress) {
      stat('progress', progress[1])
      stat('goal', progress[2])
      continue
    }
    const fields: Record<string, string> = labels[section]
    const value = money.test(a) ? parts.shift()! : parts.pop()!
    let label = parts.join(' ').toLowerCase()
    if (!Object.hasOwn(fields, label)) {
      // A cropped label can suggest a field only when the remaining fragment is unique.
      const matches = Object.keys(fields).filter(
        (key) => label.length >= 4 && (key.startsWith(label) || key.endsWith(label)),
      )
      if (matches.length !== 1 || !review) continue
      label = matches[0]
    }
    const field = fields[label]
    if (field === 'trusted' || field === 'badge') {
      if (
        /^(yes|no|trusted|untrusted|bronze|silver|gold|platinum|diamond|beginner|expert)$/i.test(value)
      )
        add('stat', { field, value }, [])
    } else if (field === 'approvalRate' ? /^\d[\d.,]*%$/.test(value) : money.test(value)) {
      if (section !== 'wallet' && value.includes('$')) continue
      stat(field, value)
    }
  }
  return markConflicts(rows)
}
