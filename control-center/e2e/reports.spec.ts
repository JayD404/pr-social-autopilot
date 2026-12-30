import { expect, test } from '@playwright/test'
import type { Batch } from '../shared/finance.ts'

const headers = { 'X-Playwright': '1' }

test.beforeEach(async ({ request, baseURL }) => {
  await expect(await request.post('/__test/reset', { headers })).toBeOK()
  const { csrf } = await (await request.get('/api/snapshot')).json()
  const auth = { Origin: baseURL!, 'X-CSRF-Token': csrf }
  const now = new Date()
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(now)
  const common = { date, observedAt: now.toISOString(), op: 'upsert' } as const
  const batch: Batch = { source: 'manual', rows: [
    { ...common, kind: 'day', accountId: 'jigs', amount: '3.125', provisional: false },
    { ...common, kind: 'day', accountId: 'jokowis', amount: '2.25', provisional: false },
    { ...common, kind: 'expense', category: 'Instabox', amount: '0.625', currency: 'USD' },
  ] }
  const preview = await request.post('/api/finance/preview', { headers: auth, data: batch })
  await expect(preview).toBeOK()
  const { ticket, issues } = await preview.json()
  expect(issues).toEqual([])
  const apply = await request.post('/api/finance/apply', { headers: auth, data: { batch, ticket } })
  await expect(apply).toBeOK()
})

test.afterEach(async ({ context, request }) => {
  await context.close()
  await expect(await request.post('/__test/reset', { headers })).toBeOK()
})

test('shared_cost: biaya bersama hanya mengurangi laba gabungan satu kali', async ({ page }) => {
  await page.goto('/#reports')
  const main = page.locator('main')
  await expect(main).toContainText('$5.3750')
  await expect(main).toContainText('$4.7500')
  await main.getByRole('combobox', { name: 'Akun' }).selectOption('jigs')
  await expect(main.locator('dl > div').filter({ hasText: 'Laba' }).locator('dd')).toHaveText('$3.1250')
  await expect(main).toContainText(/belum dialokasikan/i)
  await expect(main).not.toContainText('$4.7500')
  await expect(main).not.toContainText('$2.5000')
})

test('currency_gap: tanpa kurs, biaya asli tetap terlihat tanpa konversi palsu', async ({ page }) => {
  await page.goto('/#reports')
  const main = page.locator('main')
  await main.getByRole('combobox', { name: 'Mata uang' }).selectOption('IDR')
  await expect(main).toContainText('Kurs belum tersedia')
  await expect(main.locator('.report-entry').filter({ hasText: 'Instabox' })).toContainText('$0.6250')
  await expect(main).not.toContainText(/Rp\s*\d/)
})
