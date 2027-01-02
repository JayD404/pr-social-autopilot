import {test,expect} from '@playwright/test'

test('offline clears private content and rechecks on reconnect',async({page,context})=>{
  await page.goto('/accounts')
  await expect(page.locator('.inventoryCards')).toBeVisible()
  await context.setOffline(true)
  await expect(page.locator('.inventoryCards')).toHaveCount(0)
  await context.setOffline(false)
  await expect(page.locator('.inventoryCards')).toBeVisible({timeout:8000})
})

test('Primary blocks an active Viewer and restores read-only access',async({page,browser,baseURL})=>{
  const viewer=await browser.newPage({baseURL,extraHTTPHeaders:{'X-Fixture-Viewer':'1'}})
  await viewer.goto('/accounts')
  await expect(viewer.locator('.inventoryCards')).toBeVisible()
  await expect(viewer.locator('.cc-actions button,.balInline,nav a:is([href="/users"],[href="/settings"],[href="/saldo"],[href="/reports"],[href="/withdrawals"])')).toHaveCount(0)
  await viewer.goto('/')
  await expect(viewer.locator('[data-widget="servers"]')).toBeVisible()
  await expect(viewer.locator('[data-widget="finance"]')).toHaveCount(0)
  for(const width of [390,960,1440]){
    await page.setViewportSize({width,height:900})
    await page.goto('/users')
    await expect(page.getByRole('button',{name:/^Blokir viewer@/})).toBeVisible()
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
  await page.getByRole('button',{name:/^Blokir viewer@/}).press('Enter')
  await expect(viewer.getByText('Akses diblokir')).toBeVisible({timeout:9000})
  await expect(viewer.locator('[data-widget]')).toHaveCount(0)
  await page.getByRole('button',{name:/^Buka blokir viewer@/}).press('Enter')
  await expect(page.getByRole('button',{name:/^Blokir viewer@/})).toBeVisible()
  await viewer.goto('/accounts')
  await expect(viewer.locator('.inventoryCards')).toBeVisible()
  await expect(viewer.getByRole('button',{name:'Tambah akun'})).toHaveCount(0)
  await viewer.close()
})

test('denied sessions never start dashboard requests',async({page})=>{
  const requests:string[]=[]
  page.on('request',r=>{if(/\/api\/(events|snapshot)$/.test(r.url()))requests.push(r.url())})
  await page.route('**/api/me',r=>r.fulfill({status:403,json:{}}))
  await page.goto('/')
  await expect(page.getByText('Akses diblokir')).toBeVisible()
  expect(requests).toEqual([])
})
