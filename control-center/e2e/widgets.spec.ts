import { expect, test, type Page } from '@playwright/test'

const ids = ['chart', 'accounts', 'finance', 'servers', 'operations']
const widget = (page: Page, id: string) => page.locator(`[data-widget="${id}"]`)
const editor = (page: Page) => page.getByRole('button', { name: 'Atur widget' })
const visibleOrder = (page: Page) => page.locator('.widgetGrid > [data-widget]:not([hidden])')
  .evaluateAll(nodes => nodes.map(node => node.getAttribute('data-widget')))

test.beforeEach(async ({ request, page }) => {
  await expect(await request.post('/__test/reset', { headers: { 'X-Playwright': '1' } })).toBeOK()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/')
  await expect(editor(page)).toBeVisible()
})

test('seret, lebar, dan visibilitas tersimpan tanpa mengganti konten keuangan', async ({ page }) => {
  const chart = widget(page, 'chart')
  const accounts = widget(page, 'accounts')
  const finance = widget(page, 'finance')
  await expect(finance.locator('.summaryTiles')).toBeVisible()
  const original = await finance.locator('.financeArea').elementHandle()
  // Compare both elements in one layout frame; the entrance animation moves the whole page.
  await expect.poll(() => chart.evaluate(node => node.getBoundingClientRect().top -
    document.querySelector('[data-widget="accounts"]')!.getBoundingClientRect().top)).toBe(0)
  expect((await chart.boundingBox())!.width).toBeLessThan((await finance.boundingBox())!.width)
  await editor(page).click()
  await page.getByTitle('Seret Status akun').dragTo(page.getByTitle('Seret Grafik server'), {
    targetPosition: { x: 10, y: 4 },
  })
  await expect.poll(() => visibleOrder(page)).toEqual(['accounts', 'chart', ...ids.slice(2)])
  await page.getByRole('combobox', { name: 'Lebar Keuangan' }).selectOption('half')
  await expect(finance).toHaveAttribute('data-width', 'half')
  expect((await finance.boundingBox())!.width).toBeCloseTo((await chart.boundingBox())!.width, 0)
  expect(await finance.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  const toggle = page.getByRole('checkbox', { name: 'Keuangan' })
  await toggle.uncheck()
  await expect(finance).toBeHidden()
  await toggle.check()
  await expect(finance).toBeVisible()
  expect(await original.evaluate(node => node.isConnected)).toBe(true)
  await page.getByRole('checkbox', { name: 'Kesehatan server' }).uncheck()
  await page.reload()
  await expect.poll(() => visibleOrder(page)).toEqual(['accounts', 'chart', 'finance', 'operations'])
  await expect(finance).toHaveAttribute('data-width', 'half')
  await page.getByRole('button', { name: 'Reset tata letak' }).click()
  await expect.poll(() => visibleOrder(page)).toEqual(ids)
  await expect(finance).toHaveAttribute('data-width', 'full')
  await expect(chart).toHaveAttribute('data-width', 'half')
  await expect(accounts).toHaveAttribute('data-width', 'half')
  expect(await page.evaluate(() => localStorage.getItem('panel-layout-v1'))).toBeNull()
})

test('preset dan batas minimum satu widget', async ({ page }) => {
  await editor(page).click()
  const panel = page.locator('.widgetEditor')
  await panel.getByRole('button', { name: 'Operasional', exact: true }).click()
  await expect.poll(() => visibleOrder(page)).toEqual(['operations', 'servers', 'accounts', 'chart'])
  await panel.getByRole('button', { name: 'Ringkasan', exact: true }).click()
  await expect.poll(() => visibleOrder(page)).toEqual(ids.slice(0, 4))
  for (const name of ['Grafik server', 'Status akun', 'Kesehatan server']) {
    await panel.getByRole('checkbox', { name }).uncheck()
  }
  await expect(panel.getByRole('checkbox', { name: 'Keuangan' })).toBeDisabled()
  await expect.poll(() => visibleOrder(page)).toEqual(['finance'])
})

test('pulihkan data rusak, ID asing, duplikat, dan tata letak kosong', async ({ page }) => {
  const hidden = ids.map(id => ({ id, visible: false, width: 'full' }))
  for (const value of ['{', '{}', JSON.stringify(hidden), JSON.stringify([
    null, { id: 'unknown', visible: true, width: 'half' },
    { id: 'operations', visible: 'false', width: 'full' },
    { id: 'servers', visible: true, width: 'wide' },
    { id: 'chart', visible: true, width: 'half' }, hidden[0],
  ])]) {
    await page.evaluate(raw => localStorage.setItem('panel-layout-v1', raw), value)
    await page.reload()
    await expect.poll(() => visibleOrder(page)).toEqual(ids)
    await expect(page.locator('.widgetGrid > [data-widget]')).toHaveCount(ids.length)
    await expect(widget(page, 'chart')).toHaveAttribute('data-width', 'half')
  }
})

test('390 px: urutan keyboard, fokus, dan satu kolom', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await editor(page).press('Enter')
  const down = page.getByRole('button', { name: 'Turunkan Grafik server' })
  await down.press('Space')
  await expect(down).toBeFocused()
  await expect.poll(() => visibleOrder(page)).toEqual(['accounts', 'chart', ...ids.slice(2)])
  await page.keyboard.press('Shift+Tab')
  await expect(page.getByRole('button', { name: 'Naikkan Grafik server' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(() => visibleOrder(page)).toEqual(ids)
  await expect(widget(page, 'finance').locator('.summaryTiles')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const chart = (await widget(page, 'chart').boundingBox())!
  const accounts = (await widget(page, 'accounts').boundingBox())!
  expect(accounts.y).toBeGreaterThanOrEqual(chart.y + chart.height)
  expect(accounts.width).toBe(chart.width)
})
