import { test, expect } from '@playwright/test'

test.beforeEach(async ({ request }) => {
  // Require the isolated fixture before any inventory mutation.
  await expect(await request.post('/__test/reset', { headers: { 'X-Playwright': '1' } })).toBeOK()
})

test.afterEach(async ({ request }) => {
  const response = await request.get('/__test/ssh', { headers: { 'X-Playwright': '1' } })
  expect(await response.json()).toEqual({ sshCalls: 0 })
})

test('urutan navigasi monitoring, keuangan, administrasi dan utilitas', async ({ page }) => {
  await page.goto('/')
  const links = page.locator('.topbar nav a')
  const paths = ['/', '/accounts', '/servers', '/activity', '/logs', '/saldo', '/withdrawals', '/reports', '/users', '/alerts', '/settings']
  for (const width of [1440, 1151, 960, 390]) {
    await page.setViewportSize({width, height: 800})
    const toggle = page.getByRole('button', {name:'Menu', exact:true})
    if (await toggle.isVisible() && !(await links.first().isVisible())) await toggle.click()
    await expect(links.first()).toBeVisible()
    expect(await links.evaluateAll(items => items.map(item => item.getAttribute('href')))).toEqual(paths)
    expect(await page.locator('.barInner').evaluate(el => el.getBoundingClientRect().left + el.scrollWidth <= innerWidth + 1)).toBe(true)
  }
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
  await expect(page).toHaveURL(/\/logs\?account=/)
  await page.setViewportSize({ width: 390, height: 844 })
  for (const key of ['overview', 'activity', 'logs', 'alerts', 'accounts', 'servers', 'settings']) {
    await page.getByRole('button', { name: 'Menu', exact: true }).click()
    await page.locator(`nav a[href="/${key === 'overview' ? '' : key}"]`).click()
    await expect(page.locator('main h1').first()).toBeVisible()
    await expect(page.locator('main')).not.toContainText('Memuat tampilan…')
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth), key).toBe(true)
  }
  expect(errors).toEqual([])
})

test('judul tidak menumpuk setelah berganti tab berulang kali', async ({ page }) => {
  await page.goto('/')
  const titles = page.locator('main > h1')
  for (const key of ['accounts', 'servers', 'accounts', 'servers', 'reports', 'activity', 'logs', 'reports']) {
    const link = page.locator(`nav a[href="/${key}"]`)
    await link.click()
    await expect(titles).toHaveText([await link.innerText()])
  }
  await page.locator('nav a[href="/"]').click()
  await expect(page.locator('.pageHead h1')).toBeVisible()
  await expect(titles).toHaveCount(0)
})

test('bookmark lama, refresh, riwayat dan ikon tab', async ({ page, request }) => {
  await page.goto('/#logs?account=jigs')
  await expect(page).toHaveURL('/logs?account=jigs')
  await page.locator('nav a[href="/activity"]').click()
  await expect(page).toHaveURL('/activity')
  await page.reload()
  await expect(page).toHaveTitle('Aktivitas · PR.SOCIAL')
  await page.goBack()
  await expect(page.locator('#activity-account')).toHaveValue('jigs')
  await page.goForward()
  await expect(page.locator('main > h1')).toHaveText('Aktivitas')
  const icon = await page.locator('link[rel=icon]').getAttribute('href')
  const response = await request.get(icon!)
  expect(response.headers()['content-type']).toContain('image/svg+xml')
  expect((await request.get('/api/not-a-page')).status()).toBe(404)
})

test('skeleton menunggu data, kartu mengikuti pointer dan efek bisa dijeda', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/snapshot', async route => {
    await held
    await route.continue()
  })
  await page.goto('/#accounts')
  await expect(page.locator('.loadingCard').first()).toBeVisible()
  release()
  const card = page.locator('.cc-account').first()
  await card.hover({ position: { x: 28, y: 28 } })
  await expect(page.locator('.loadingCard')).toHaveCount(0)
  await expect.poll(() => card.evaluate(el => getComputedStyle(el).transform)).toMatch(/^matrix3d/)
  await page.getByRole('button', { name: 'Jeda animasi' }).click()
  await card.hover()
  await expect(card).toHaveCSS('transform', 'none')
  await expect(page.locator('.silkText')).toHaveCSS('animation-name', 'none')
})

test('gerak latar dapat dijeda tanpa menghentikan panel dan mengikuti preferensi sistem', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  const waves = page.locator('.signalField .current')
  await expect(waves).toHaveCSS('animation-name', 'drift')
  await page.getByRole('button', { name: 'Jeda animasi' }).click()
  await expect(waves).toHaveCSS('animation-name', 'none')
  await page.reload()
  await expect(waves).toHaveCSS('animation-name', 'none')
  await expect(page.getByText('Lokal terhubung')).toBeVisible()
  await page.getByRole('button', { name: 'Aktifkan animasi' }).click()
  await expect(waves).toHaveCSS('animation-name', 'drift')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(waves).toHaveCSS('animation-name', 'none')
})

test('grafik arsip mengikuti pilihan VM dan waktu tanpa mengaktifkan SSH', async ({ page }) => {
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      close() {}
    } as unknown as typeof EventSource
  })
  await page.route('**/api/snapshot', async route => {
    const data = await (await route.fetch()).json()
    const at = Date.now() - 86400000
    const serverId = data.servers[1].id
    data.history = [20, 0].map(minutes => ({
      serverId, at: at - minutes * 60000, cpu: 17, ram: 61, disk: 31, uptime: 2400, reviews: {},
    }))
    data.health[serverId] = { connected: null, stale: true, lastSuccess: at, sample: data.history[1] }
    await route.fulfill({ json: data })
  })
  await page.goto('/')
  const chart = page.locator('.scope')
  await expect(chart).toContainText('Arsip')
  await page.locator('.branch button').first().click()
  await expect(chart).toContainText('Belum ada sampel')
  await page.locator('.branch button').nth(1).click()
  await expect(chart).toContainText('Arsip')
  await expect(chart).toContainText('Ada celah data')
  await expect(chart.locator('.readings')).toContainText('17%')
  await chart.getByRole('button', { name: '15 mnt' }).click()
  await expect(chart).not.toContainText('Ada celah data')
  await expect(page.locator('.branch .online')).toHaveCount(0)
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
  const contrast = () => apply.evaluate(button => {
    const style = getComputedStyle(button)
    const luminance = (color: string) => {
      const [r, g, b] = color.match(/\d+/g)!.map(Number).map(n => n / 255)
        .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
      return .2126 * r + .7152 * g + .0722 * b
    }
    if (style.backgroundColor.startsWith('rgba') || Number(style.opacity) < 1) return 0
    const a = luminance(style.color), b = luminance(style.backgroundColor)
    return (Math.max(a,b) + .05) / (Math.min(a,b) + .05)
  })
  await expect(apply).toBeEnabled()
  await expect.poll(contrast).toBeGreaterThanOrEqual(4.5)
  await page.getByLabel('Interval (detik)').fill('90')
  await expect(apply).toBeDisabled()
  await expect.poll(contrast).toBeGreaterThanOrEqual(4.5)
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
