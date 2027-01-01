import { test, expect } from '@playwright/test'

test.beforeEach(async ({request}) => {
  await expect(await request.post('/__test/reset',{headers:{'X-Playwright':'1'}})).toBeOK()
})
test.afterEach(async ({request}) => {
  expect(await (await request.get('/__test/ssh',{headers:{'X-Playwright':'1'}})).json()).toEqual({sshCalls:0})
})

test('kesehatan panel terpisah dari riwayat VM yang dijeda', async ({page}) => {
  await page.goto('/')
  const ops = page.locator('.operations')
  await expect(ops.getByText('Kesehatan panel')).toBeVisible()
  await expect(ops.locator('.ops-stats dd').first()).toHaveText('Tidak diketahui')
  await expect(ops.locator('.ops-empty')).toBeVisible()
  await expect(ops.getByText('Peta operasional')).toHaveCount(0)
  const vm = ops.getByRole('combobox',{name:'Server riwayat VM'})
  await vm.selectOption({index:0})
  await ops.getByRole('button',{name:'7 hari'}).click()
  await expect(ops.locator('.ops-bars > div')).toHaveCount(28)
  await expect(ops.locator('.ops-stats')).toContainText('Cakupan (7 hari)')
  await expect(ops.getByText('Aplikasi dashboard')).toBeVisible()
  await expect(ops.getByText('Mesin host')).toBeVisible()
  await expect(page.locator('.machine').first()).toContainText('Heartbeat SSH terakhir: belum tercatat')
  await page.setViewportSize({width:390,height:844})
  await ops.locator('summary').filter({hasText:'Rincian per'}).click()
  expect(await page.evaluate(()=>document.body.scrollWidth<=innerWidth)).toBe(true)
})

test('kanal offline tidak dapat dikirim, jam tenang tersimpan', async ({page}) => {
  await page.goto('/alerts')
  const panel = page.locator('.notificationOptions')
  await expect(panel.getByLabel('Telegram',{exact:true})).toBeDisabled()
  await expect(panel.getByLabel('Web Push',{exact:true})).toBeDisabled()
  await expect(panel.getByRole('button',{name:'Uji notifikasi'})).toBeDisabled()
  await panel.getByLabel('Mulai').fill('22:00')
  await panel.getByLabel('Selesai').fill('06:00')
  await panel.getByText('Simpan notifikasi').click()
  await expect(panel).toContainText('Pengaturan notifikasi disimpan.')
  await page.reload()
  await expect(panel.getByLabel('Mulai')).toHaveValue('22:00')
})
