import Papa from 'papaparse'
import { expect, test } from 'vitest'
import { exportCsv, parseCsv, template } from '../shared/finance-csv.ts'

const common = { accountId: 'a1', date: '2026-12-30', observedAt: '2026-12-30T12:00:00Z', op: 'upsert' } as const
const day = { ...common, kind: 'day', amount: '1.20', provisional: false } as const
const adjustment = { ...common, kind: 'adjustment', ref: 'A,1', amount: '-0.0862', included: null } as const
const header = 'accountId,date,observedAt,amount,provisional'
const line = 'a1,2026-12-30,2026-12-30T12:00:00Z,1.20,false'

test('csv_limits', () => {
  const full = `${header}\n${(line + '\n').repeat(1000)}`
  expect(parseCsv(full, 'day').rows).toHaveLength(1000)
  expect(parseCsv(full + line, 'day').issues[0].index).toBe(1002)
  expect(parseCsv('é'.repeat(524289), 'day').issues[0].message).toContain('1 MiB')
})

test('csv_dialect', () => {
  expect(template('day').trim()).toBe(header)
  expect(parseCsv(`\uFEFF${header}\r\n${line}\r\n`, 'day')).toEqual({ rows: [day], issues: [] })
  const quoted = `${template('adjustment').trim()}\na1,2026-12-30,2026-12-30T12:00:00Z,"A,1",-0.0862,`
  expect(parseCsv(quoted, 'adjustment')).toEqual({ rows: [adjustment], issues: [] })
  expect(parseCsv(`${header},date\n${line},`, 'day').issues[0]).toMatchObject({ index: 1, field: 'date' })
  const invalid = parseCsv(`${header}\n${line}\n${line.replace('12-30', '02-30')}`, 'day')
  expect(invalid.issues[0]).toMatchObject({ index: 3, field: 'date' })
  expect(invalid.rows).toEqual([])
})

test('csv_templates: only counters are converted to numbers; IDs and amounts stay strings', () => {
  const base = '001,2026-12-30,2026-12-30T12:00:00Z,'
  const samples = [
    ['stat', 'todayTasks,012,', { field: 'todayTasks', value: '012' }],
    ['linked', 'Social,@alias,12,0,Active', { followers: 12, tasks: 0 }],
    ['withdrawal', ',1.20,Bank,***123,Pending', { status: 'Pending', amount: '1.20' }],
    ['expense', 'Hosting,IDR,20000,', { amount: '20000', currency: 'IDR' }],
  ] as const
  for (const [kind, fields, expected] of samples) {
    const result = parseCsv(template(kind) + base + fields, kind)
    expect(result.issues).toEqual([])
    expect(result.rows[0]).toMatchObject({ kind, accountId: '001', ...expected })
  }
  const invalid = parseCsv(template('linked') + base + 'Social,@alias,1e2,0,Active', 'linked')
  expect(invalid.issues[0]).toMatchObject({ index: 2, field: 'followers' })
})

test.each([
  `${header},unknown\n${line},x`, header.replaceAll(',', ';'), header,
  `${header}\n${line}\0`, `${header}\n${line},`, `${header}\n"${line}`,
  `${header}\n${line.replace('1.20', '"1,20"')}`, `${header}\n${line.replace('false', 'no')}`,
])('rejects invalid CSV %#', text => {
  expect(parseCsv(text, 'day').issues.length).toBeGreaterThan(0)
})

test('csv_formula: protects mixed report text without changing monetary values', () => {
  const refs = ['=1+1', ' \t+1', '\u0001@SUM(1)', '-123', 'A,"B"']
  const csv = exportCsv([day, ...refs.map(ref => ({ ...adjustment, ref }))])
  const { data, errors } = Papa.parse<Record<string, string>>(csv, { header: true })
  expect(errors).toEqual([])
  expect(data[0]).toMatchObject({ kind: 'day', amount: '1.20', provisional: 'false', ref: '' })
  expect(data.slice(1).map(row => row.ref)).toEqual(["'=1+1", "' \t+1", "'\u0001@SUM(1)", "'-123", 'A,"B"'])
  expect(data[1]).toMatchObject({ kind: 'adjustment', amount: '-0.0862', included: '' })
})
