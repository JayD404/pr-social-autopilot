import Papa from 'papaparse'
import { rowSchema, type Issue, type Row } from './finance.ts'

type Kind = Row['kind']
const maxBytes = 1024 * 1024
const encoder = new TextEncoder()
const common = ['accountId', 'date', 'observedAt']
const columns: Partial<Record<Kind, string[]>> = {
  stat: [...common, 'field', 'value', 'network'],
  linked: [...common, 'network', 'handle', 'followers', 'tasks', 'status'],
  day: [...common, 'amount', 'provisional'],
  adjustment: [...common, 'ref', 'amount', 'included'],
  withdrawal: [...common, 'ref', 'amount', 'method', 'masked', 'status'],
  expense: [...common, 'category', 'currency', 'amount', 'serverId'],
}

export function template(kind: Kind): string {
  if (!Object.hasOwn(columns, kind)) throw new RangeError('Jenis CSV tidak didukung.')
  return columns[kind]!.join(',') + '\r\n'
}

function decode(field: string, value: string) {
  if (!value) return field === 'included' ? null : undefined
  if (field === 'included' || field === 'provisional') {
    if (value === 'true' || value === 'false') return value === 'true'
  }
  if ((field === 'followers' || field === 'tasks') && /^\d+$/.test(value)) return Number(value)
  return value
}

// CSV issues use one-based record numbers, including the header. Never return a partial batch.
export function parseCsv(text: string, kind: Kind): { rows: Row[]; issues: Issue[] } {
  const fail = (index: number, field: string, message: string) => ({
    rows: [],
    issues: [{ index, field, message }],
  })
  if (!Object.hasOwn(columns, kind)) return fail(1, 'kind', 'Jenis CSV tidak didukung.')
  if (text.length > maxBytes || encoder.encode(text).length > maxBytes)
    return fail(1, 'csv', 'CSV melebihi 1 MiB.')

  const { data, errors } = Papa.parse<string[]>(text.replace(/(?:\r\n|\n|\r)$/, ''), {
    delimiter: ',',
    dynamicTyping: false,
    preview: 1002,
  })
  if (errors.length) return fail((errors[0].row ?? 0) + 1, 'csv', 'Pengutipan CSV tidak valid.')
  const expected = columns[kind]!
  const [header, ...records] = data
  if (!header) return fail(1, 'csv', 'Header CSV wajib diisi.')
  for (const [i, field] of header.entries()) {
    if (!expected.includes(field))
      return fail(1, String(i + 1), 'Kolom tidak dikenal. Gunakan pemisah koma.')
    if (header.indexOf(field) !== i) return fail(1, field, 'Kolom ganda.')
  }
  const missing = expected.find((field) => !header.includes(field))
  if (missing) return fail(1, missing, 'Kolom wajib tidak ditemukan.')
  if (!records.length) return fail(2, 'csv', 'CSV tidak memiliki data.')
  if (records.length > 1000) return fail(1002, 'csv', 'Maksimal 1.000 baris data.')

  const rows: Row[] = []
  const issues: Issue[] = []
  for (const [i, cells] of records.entries()) {
    const index = i + 2
    const nul = cells.findIndex((cell) => cell.includes('\0'))
    if (nul !== -1) return fail(index, header[nul] ?? String(nul + 1), 'Karakter NUL tidak diizinkan.')
    if (cells.length !== header.length) {
      issues.push({
        index,
        field: header[cells.length] ?? String(header.length + 1),
        message: 'Jumlah kolom tidak sesuai.',
      })
      continue
    }
    const input: Record<string, unknown> = { kind, op: 'upsert' }
    header.forEach((field, j) => {
      const value = decode(field, cells[j])
      if (value !== undefined) input[field] = value
    })
    const result = rowSchema.safeParse(input)
    if (result.success) rows.push(result.data)
    else
      for (const issue of result.error.issues) {
        issues.push({ index, field: String(issue.path[0] ?? 'csv'), message: 'Nilai tidak valid.' })
      }
  }
  if (issues.length) return { rows: [], issues }
  if (encoder.encode(JSON.stringify({ source: 'csv', rows })).length > maxBytes)
    return fail(1, 'csv', 'JSON hasil impor melebihi 1 MiB.')
  return { rows, issues }
}

const reportColumns = [
  ...new Set([
    'kind',
    'id',
    ...Object.values(columns).flat(),
    'minimum',
    'idrPerUsd',
    'archived',
    'source',
    'recordedAt',
    'lockedRate',
    'serverLabel',
  ]),
]

function exportCell(row: Record<string, unknown>, field: string) {
  const value = row[field]
  if (typeof value !== 'string') return value ?? ''
  if (field === 'amount' && /^-\d+(?:\.\d+)?$/.test(value)) return value
  return /^[\s\p{Cc}\p{Cf}]*[=+@-]/u.test(value) ? "'" + value : value
}

export function exportCsv(rows: Row[]): string {
  return Papa.unparse([
    reportColumns,
    ...rows.map((row) => reportColumns.map((field) => exportCell(row, field))),
  ])
}
