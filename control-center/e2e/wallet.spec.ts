import { expect, test, type Page } from '@playwright/test'
import type { Row } from '../shared/finance.ts'

test('threshold: saldo sama dengan minimum hanya ditandai saat lengkap dan segar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  let stale = false, partial = false
  await page.route('**/api/finance/report**', async route => {
    const response = await route.fetch()
    const report = await response.json()
    const observedAt = new Date(Date.now() - (stale ? 25 * 3600000 : 0)).toISOString()
    const account = report.accounts[0]
    const value = new URL(response.url()).searchParams.get('currency') === 'IDR' ? '33600' : '2.100001'
    account.stats.balance = { value, originalUsd: '2.100001', asOf: observedAt, source: 'manual', stale, partial }
    account.methods = [{ kind: 'method', accountId: account.id, method: 'USDT / TRC20',
      minimum: '2.100001', masked: 'T3***98', date: observedAt.slice(0, 10), observedAt, op: 'upsert' }]
    await route.fulfill({ response, json: { ...report, accounts: [account] } })
  })
  await page.goto('/#wallet')
  const threshold = page.getByText('Mencapai minimum', { exact: true })
  await expect(threshold).toBeVisible()
  const link = page.getByRole('link', { name: 'Buka PR.SOCIAL' })
  await expect(link).toHaveAttribute('href', 'https://pr.social/')
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true)
  stale = true
  await page.reload()
  await expect(page.getByText('T3***98')).toBeVisible()
  await expect(threshold).toHaveCount(0)
  stale = false
  partial = true
  await page.reload()
  await expect(page.getByText('T3***98')).toBeVisible()
  await expect(threshold).toHaveCount(0)
})

async function record(page: Page, row: Row) {
  return page.evaluate(async entry => {
    const { csrf } = await (await fetch('/api/snapshot')).json()
    async function post(action: string, body: unknown) {
      const response = await fetch('/api/finance/' + action, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify(body),
      })
      if (!response.ok) throw new Error(await response.text())
      return response.json()
    }
    const batch = { source: 'manual', rows: [entry] }
    const { ticket, issues } = await post('preview', batch)
    if (issues.length) throw new Error(JSON.stringify(issues))
    if (!ticket) throw new Error('Tiket pratinjau tidak tersedia')
    return post('apply', { batch, ticket })
  }, row)
}

test('paid_once: Pending → Paid dan impor ulang menghasilkan satu WD dan satu pengingat baru', async ({ page }) => {
  await page.goto('/#withdrawals')
  const accountId = await page.evaluate(async () => (await (await fetch('/api/snapshot')).json()).accounts[0].id)
  const ref = `wd-test-${Date.now()}`
  const now = new Date().toISOString()
  const date = await page.getByLabel('Sampai', { exact: true }).inputValue()
  const row: Row = { kind: 'withdrawal', accountId, ref, op: 'upsert', amount: '0.500001',
    method: 'USDT / TRC20', masked: 'T3***98', date, status: 'Pending',
    observedAt: new Date(Date.now() - 60000).toISOString() }
  expect((await record(page, row)).added).toBe(1)
  const report = await page.request.get('/api/finance/report', {params:{from:date,to:date,unit:'day',currency:'USD'}})
  await expect(report).toBeOK()
  await page.reload()
  const payment = page.getByRole('row').filter({ hasText: ref })
  await expect(payment).toContainText('Pending')
  const reminders = page.getByRole('region', { name: 'Pengingat lokal' }).getByRole('listitem').filter({ hasText: 'Pending → Paid' })
  const before = (await report.json()).notifications.filter((text: string) => text.includes('Pending → Paid')).length
  const paid = { ...row, observedAt: now, status: 'Paid' as const }
  expect((await record(page, paid)).updated).toBe(1)
  expect((await record(page, paid)).skipped).toBe(1)
  await page.reload()
  await expect(payment).toHaveCount(1)
  await expect(payment).toContainText('Paid')
  await expect(payment).toContainText('T3***98')
  await expect(payment).toContainText('$0.500001')
  await expect(reminders).toHaveCount(before + 1)
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true)
})
