import { expect, test, type Page } from '@playwright/test'
import type { Metric, Report } from '../shared/report.ts'

const accounts = ['A', 'B'].map(id => ({ id, alias: `Akun ${id}`, serverId: 'test', username: '',
  email: '', profile: '', notes: '', createdDate: '' }))
const snapshot = { accounts, servers: [], health: {}, processes: {}, alerts: [], history: [],
  preferences: { timezone: 'Asia/Jakarta', cpu: 80, ram: 80, disk: 80, interval: 30, paused: true } }

function report(id: string | null): Report {
  const asOf = new Date(Date.now() - 25 * 3600000).toISOString()
  const metric: Metric = { value: id === 'A' ? '789.1234' : '1.2', source: 'csv', stale: true, partial: true, asOf }
  const empty = { ...metric, value: null, source: null, asOf: null, stale: false }
  return {
    revision: 1, cards: { balance: empty, paidOut: empty, earnings: metric, expenses: empty,
      today: empty, adjustments: empty, profit: empty },
    accounts: accounts.filter(a => !id || a.id === id).map(a => ({ ...a, archived: a.id === 'B',
      stats: { today: metric }, networks: {}, linked: [], methods: [], earnings: metric })),
    series: [metric.value, null, '0'].map((earnings, i) => ({ date: `2026-12-0${i + 1}`, earnings,
      partial: earnings === null, adjustments: null, expenses: null, profit: null })),
    coverage: { observed: 2, expected: 3, missingRate: false, unresolved: false, provisional: true },
    expenses: [], notifications: [],
  }
}

async function open(page: Page, delayA?: () => Promise<void>) {
  await page.route('**/api/snapshot', route => route.fulfill({ json: snapshot }))
  await page.route('**/api/finance/rows*', route => route.fulfill({ json: { rows: [], next: null, revision: 1 } }))
  await page.addInitScript(() => {
    class Stream extends EventTarget {
      onmessage?: (event: MessageEvent) => void
      emit = (event: Event) => this.onmessage?.(new MessageEvent('message', { data: (event as CustomEvent).detail }))
      constructor() { super(); window.addEventListener('mock-monitor', this.emit) }
      close() { window.removeEventListener('mock-monitor', this.emit) }
    }
    Object.defineProperty(window, 'EventSource', { value: Stream })
  })
  await page.route('**/api/finance/report*', async route => {
    const id = new URL(route.request().url()).searchParams.get('accountId')
    if (id === 'A') await delayA?.()
    await route.fulfill({ json: report(id) })
  })
  await page.goto('/#earnings')
  await expect(page.getByRole('heading', { name: 'Perbandingan akun' })).toBeVisible()
  return page.getByRole('combobox', { name: /akun/i })
}

test('late_filter', async ({ page }) => {
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  let started!: () => void
  const requested = new Promise<void>(resolve => { started = resolve })
  const filter = await open(page, () => { started(); return held })
  await filter.selectOption('A')
  await requested
  await filter.selectOption('B')
  const selected = page.getByRole('heading', { name: 'Detail Akun B' })
  await expect(selected).toBeVisible()
  release()
  await page.waitForLoadState('networkidle')
  await expect(selected).toBeVisible()
  await expect(page.getByText(/789\.1234/)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Pulihkan akun' })).toBeVisible()
})

test('missing', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page)
  await expect(page.getByText(/Cakupan parsial/)).toBeVisible()
  await expect(page.locator('.earn-bars li')).toHaveCount(2)
  await expect(page.locator('.earn-bars li').last()).toContainText('$0.0000')
  await page.getByRole('button', { name: 'Periode penuh' }).click()
  await expect(page.locator('.earn-trend .recharts-surface').first()).toBeVisible()
  await page.getByRole('button', { name: 'Ringkas' }).click()
  const toggle = page.getByText('Tabel penghasilan')
  await toggle.focus()
  await page.keyboard.press('Enter')
  const table = page.getByRole('table', { name: 'Penghasilan per periode' })
  await expect(table.getByRole('row').filter({ hasText: '2026-12-02' })).toContainText('—')
  await expect(table.getByRole('row').filter({ hasText: '2026-12-03' })).toContainText('$0.0000')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('stale_metric', async ({ page }) => {
  const filter = await open(page)
  await filter.selectOption('A')
  const tasks = page.getByRole('region', { name: 'My Tasks' })
  await expect(tasks).toContainText('Usang')
  await page.evaluate(data => window.dispatchEvent(new CustomEvent('mock-monitor', { detail: JSON.stringify(data) })),
    { ...snapshot, accounts: accounts.map(a => ({ ...a, alias: a.alias + ' baru' })) })
  await expect(filter.locator('option[value=A]')).toContainText('Akun A baru')
  await expect(tasks).toContainText('Usang')
  await expect(tasks).toContainText('CSV')
  await expect(page.getByRole('button', { name: 'Arsipkan akun' })).toBeVisible()
})
