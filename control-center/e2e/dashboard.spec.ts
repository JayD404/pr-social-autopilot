import { test, expect } from '@playwright/test'

test.beforeEach(async ({ request }) => {
  // Require the isolated fixture before any inventory mutation.
  await expect(await request.post('/__test/reset', { headers: { 'X-Playwright': '1' } })).toBeOK()
})

test.afterEach(async ({ request }) => {
  const response = await request.get('/__test/ssh', { headers: { 'X-Playwright': '1' } })
  expect(await response.json()).toEqual({ sshCalls: 0 })
})

test('inventaris offline, navigasi keyboard dan menu pada 390 px', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')
  await expect(page.getByText('Lokal terhubung')).toBeVisible()
  await expect(page.locator('.person')).toHaveCount(3)
  await expect(page.locator('.machine')).toHaveCount(2)
  await expect(page.locator('.person .online')).toHaveCount(0)
  await page.getByRole('link', { name: 'Log jokowis' }).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#logs\?account=/)
  await page.setViewportSize({ width: 390, height: 844 })
  for (const key of ['overview', 'activity', 'logs', 'alerts', 'accounts', 'servers', 'settings']) {
    await page.getByRole('button', { name: 'Menu', exact: true }).click()
    await page.locator(`nav a[href="#${key}"]`).click()
    await expect(page.locator('main h1').first()).toBeVisible()
    await expect(page.locator('main')).not.toContainText('Memuat tampilan…')
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth), key).toBe(true)
  }
  expect(errors).toEqual([])
})

test('dua tab menerima inventaris sama tanpa menyalakan SSH', async ({ context, page }) => {
  const other = await context.newPage()
  await Promise.all([page.goto('/'), other.goto('/')])
  for (const tab of [page, other]) await expect(tab.getByText('Lokal terhubung')).toBeVisible()
  const change = async (alias: string) =>
    page.evaluate(async (name) => {
      const data = await (await fetch('/api/snapshot')).json()
      const account = data.accounts[0]
      const result = await fetch('/api/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': data.csrf },
        body: JSON.stringify({ ...account, alias: name }),
      })
      if (!result.ok) throw new Error('HTTP ' + result.status)
      return account.alias
    }, alias)
  const original = await change('uji-sinkron')
  try {
    await expect(other.getByRole('link',{name:'Log uji-sinkron'})).toBeVisible()
    await other.reload()
    await expect(other.getByRole('link',{name:'Log uji-sinkron'})).toBeVisible()
  } finally {
    await change(original)
  }
})

test('perubahan draft membatalkan hasil uji koneksi',async({page})=>{
  await page.route('**/api/servers/probe',r=>r.fulfill({json:{ticket:'fixture'}}))
  await page.goto('/#servers')
  await page.getByRole('button',{name:'Edit server Instabox'}).click()
  await page.getByLabel('Alias SSH lokal').fill('test-box')
  const probe=page.getByRole('button',{name:'Uji koneksi'})
  await expect(probe).toBeDisabled()
  await page.getByLabel(/Saya mengerti/).check()
  await probe.click()
  const apply=page.getByRole('button',{name:'Terapkan'})
  await expect(apply).toBeEnabled()
  await page.getByLabel('Interval (detik)').fill('90')
  await expect(apply).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('jeda aktivitas bukan kegagalan proses', async ({ page }) => {
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      close() {}
    } as unknown as typeof EventSource
  })
  await page.route('**/api/snapshot', async (r) => {
    const res = await r.fetch(),
      d = await res.json(),
      a = d.accounts[0]
    d.servers.find((s: { id: string }) => s.id === a.serverId).paused = false
    d.health[a.serverId] = { connected: true, stale: false, lastSuccess: Date.now() }
    d.processes[a.id] = {
      running: true,
      lastActivity: Date.now() - 1000000,
      reason: 'Belum ada aktivitas baru',
      events: [],
    }
    await r.fulfill({ json: d })
  })
  await page.goto('/')
  await expect(page.getByText('Belum ada aktivitas baru')).toBeVisible()
  await expect(page.getByText('Berjalan', { exact: true })).toBeVisible()
})
