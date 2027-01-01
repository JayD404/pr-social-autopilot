import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import Papa from 'papaparse'
import { readArchive } from '../shared/finance-backup.ts'
import type { Batch, Receipt } from '../shared/finance.ts'

const headers = { 'X-Playwright': '1' }
const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(new Date())
const base = { accountId: 'jigs', date, observedAt: `${date}T01:00:00Z`, op: 'upsert' } as const

async function commit(page: Page, batch: Batch): Promise<Receipt> {
  return page.evaluate(async batch => {
    const { csrf } = await (await fetch('/api/snapshot')).json()
    async function post(path: string, data: unknown) {
      const res = await fetch('/api/finance/' + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify(data),
      })
      if (!res.ok) throw Error(`${path}: HTTP ${res.status}`)
      return res.json()
    }
    const { ticket, issues } = await post('preview', batch)
    if (!ticket) throw Error(JSON.stringify(issues))
    return post('apply', { batch, ticket })
  }, batch)
}

test.beforeEach(async ({ request, context, baseURL }) => {
  await expect(await request.post('/__test/reset', { headers })).toBeOK()
  await context.route(/^https?:/, route => new URL(route.request().url()).origin === baseURL
    ? route.continue() : route.abort())
})

test.afterEach(async ({ context, request }) => {
  await context.close()
  const { sshCalls } = await (await request.get('/__test/ssh', { headers })).json()
  expect(sshCalls).toBe(0)
  await expect(await request.post('/__test/reset', { headers })).toBeOK()
})

test('offline_roundtrip', async ({ page, request, baseURL }) => {
  await page.goto('/#reports')
  await page.getByRole('button', { name: /Perbarui Data/i }).click()
  const csv = `accountId,date,observedAt,amount,provisional\njigs,${date},${base.observedAt},0.90,true`
  const importer = page.getByRole('dialog')
  await importer.getByRole('button', { name: /CSV/ }).click()
  await importer.getByLabel('Jenis CSV').selectOption('day')
  await importer.getByLabel('Berkas CSV').setInputFiles({ name: 'day.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await importer.getByRole('button', { name: 'Pratinjau' }).click()
  await importer.getByRole('button', { name: 'Simpan' }).click()
  await expect(importer).toContainText('1 ditambahkan')
  await importer.getByRole('button', { name: 'Tutup' }).click()
  const day = { ...base, kind: 'day', observedAt: `${date}T02:00:00Z`, amount: '1.2', provisional: false } as const
  const wd = { ...base, kind: 'withdrawal', method: 'Test', ref: 'wd-roundtrip', masked: '***123', amount: '0.5' } as const
  expect(await commit(page, { source: 'manual', rows: [day, { ...wd, status: 'Pending' }] }))
    .toMatchObject({ updated: 1, added: 1 })
  expect(await commit(page, { source: 'manual', rows: [
    { ...wd, observedAt: day.observedAt, status: 'Paid' },
    { ...base, kind: 'expense', category: 'AWS', amount: '0.25', currency: 'USD' },
    { ...base, kind: 'adjustment', ref: 'refund-roundtrip', amount: '-0.1', included: false },
  ] })).toMatchObject({ updated: 1, added: 2 })
  const main = page.locator('main')
  await expect(main).toContainText(/0[.,]8500/)
  const exported = async () => {
    await main.getByRole('combobox', { name: 'Akun' }).selectOption(base.accountId)
    const download = page.waitForEvent('download')
    await main.getByRole('link', { name: 'Ekspor CSV' }).first().click()
    const text = await readFile(await (await download).path(), 'utf8')
    return Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: true }).data
  }
  const saved = await exported()
  expect(saved).toHaveLength(4)
  expect(saved).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'day', amount: '1.2' }),
    expect.objectContaining({ kind: 'withdrawal', ref: wd.ref, status: 'Paid' }),
    expect.objectContaining({ kind: 'expense', amount: '0.25' }),
    expect.objectContaining({ kind: 'adjustment', amount: '-0.1' }),
  ]))
  const backup = await request.get('/api/finance/backup')
  await expect(backup).toBeOK()
  await commit(page, { source: 'manual', rows: [{ ...day, observedAt: `${date}T03:00:00Z`, amount: '9' }] })
  await expect(main).toContainText(/8[.,]6500/)
  const { manifest, parts } = readArchive(await backup.body())
  const { csrf } = await (await request.get('/api/snapshot')).json()
  async function restore(action: string, data: object) {
    const response = await request.post('/api/finance/restore/' + action, {
      headers: { Origin: baseURL!, 'X-CSRF-Token': csrf }, data,
    })
    await expect(response).toBeOK()
    return response
  }
  const { stage } = await (await restore('start', { manifest })).json()
  for (const [index, part] of parts.entries()) {
    await restore('part', { stage, index, base64: Buffer.from(part).toString('base64') })
  }
  const preview = await (await restore('preview', { stage, mapping: {} })).json()
  expect(preview.version).toBe(2)
  expect(preview.ticket).toBeTruthy()
  await restore('apply', { stage, ticket: preview.ticket })
  await expect(main).toContainText(/0[.,]8500/)
  expect(await exported()).toEqual(saved)
})

test('mobile_keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const fits = async () => {
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth,
    }))
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth)
  }
  const headings = { earnings: 'Perbandingan akun', wallet: 'jigs', withdrawals: 'Riwayat penarikan', reports: 'Laba periode' }
  for (const [route, name] of Object.entries(headings)) {
    await page.goto('/#' + route)
    const button = page.getByRole('button', { name: /Perbarui Data/i })
    await expect(button).toBeVisible()
    await expect(page.locator(`nav a[href="/${route}"]`)).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
    await fits()
    await button.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog')).toBeVisible()
    await fits()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(button).toBeFocused()
  }
})

test('two_tabs', async ({ page, context }) => {
  const other = await context.newPage()
  await Promise.all([page.goto('/#earnings'), other.goto('/#earnings')])
  const account = other.getByRole('combobox', { name: 'Akun' })
  await expect(account).toBeVisible()
  await account.selectOption(base.accountId)
  await other.evaluate(() => new Promise<void>((resolve, reject) => {
    const events = new EventSource('/api/events')
    events.onerror = () => reject(Error('SSE tidak tersambung'))
    events.addEventListener('finance', event => {
      const { revision } = JSON.parse(event.data)
      sessionStorage.setItem('revisions', JSON.stringify([...JSON.parse(sessionStorage.getItem('revisions') || '[]'), revision]))
      resolve()
    })
  }))
  const result = await commit(page, { source: 'manual', rows: [
    { ...base, kind: 'day', amount: '2.2752', provisional: false },
    { ...base, kind: 'day', accountId: 'jokowis', amount: '7.6543', provisional: false },
  ] })
  await expect(other.locator('main')).toContainText(/2[.,]2752/)
  await expect(other.locator('main')).not.toContainText(/7[.,]6543/)
  await expect(account).toHaveValue(base.accountId)
  expect(await other.evaluate(() => JSON.parse(sessionStorage.getItem('revisions')!)))
    .toEqual([result.revision - 1, result.revision])
})
