import { expect, test, type Page } from '@playwright/test'
import { template } from '../shared/finance-csv.ts'

const headers = { 'X-Playwright': '1' }
test.beforeEach(async ({ request }) => {
  await expect(await request.post('/__test/reset', { headers })).toBeOK()
})
test.afterEach(async ({ context, request }) => {
  await context.close()
  await expect(await request.post('/__test/reset', { headers })).toBeOK()
})

async function open(page: Page) {
  await page.getByRole('button', { name: /Perbarui Data/i }).click()
  const dialog = page.getByRole('dialog', { name: 'Perbarui Data' })
  await expect(dialog).toBeVisible()
  return dialog
}

async function manual(page: Page, amount: string, hour = '09') {
  await page.goto('/')
  const dialog = await open(page)
  await dialog.getByRole('combobox', { name:'Akun', exact: true }).selectOption('jigs')
  await dialog.getByLabel('Tanggal situs').fill('2026-01-10')
  await dialog.getByLabel(/Waktu observasi/).fill(`2026-01-10T${hour}:00:00`)
  await dialog.getByLabel('Nominal (USD)').fill(amount)
  return dialog
}

test('dua WD terpisah dengan nominal sama dan hanya satu referensi',async({page})=>{
  await page.goto('/')
  for(const ref of ['', 'second']){
    const dialog=await open(page)
    await dialog.getByRole('button',{name:'CSV'}).click()
    await dialog.getByLabel('Jenis CSV').selectOption('withdrawal')
    const csv=template('withdrawal')+`jigs,2026-01-10,2026-01-10T15:00:00Z,${ref},1.20,USDT,***123,Paid`
    await dialog.getByLabel('Berkas CSV').setInputFiles({name:'wd.csv',mimeType:'text/csv',buffer:Buffer.from(csv)})
    const preview=dialog.getByRole('button',{name:'Pratinjau'})
    await preview.click()
    if(ref){
      await expect(dialog.getByRole('button',{name:'Simpan'})).toBeDisabled()
      await dialog.getByRole('button',{name:'Konfirmasi transaksi baru'}).click()
      await preview.click()
    }
    await dialog.getByRole('button',{name:'Simpan'}).click()
    await expect(dialog.getByRole('status')).toContainText('1 ditambahkan')
    await dialog.getByRole('button',{name:'Tutup'}).click()
  }
})

test('manual_csv_same_day', async ({ page }) => {
  const dialog = await manual(page, '0.90')
  await dialog.getByRole('button', { name: 'Pratinjau' }).click()
  await dialog.getByRole('button', { name: 'Simpan' }).click()
  await expect(dialog.getByRole('status')).toContainText('1 ditambahkan')
  await dialog.getByRole('button', { name: 'Tutup' }).click()
  await open(page)
  await dialog.getByRole('button', { name: 'CSV' }).click()
  const csv = template('day') + 'jigs,2026-01-10,2026-01-10T15:00:00Z,1.20,false'
  await dialog.getByLabel('Berkas CSV').setInputFiles({ name: 'day.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await dialog.getByRole('button', { name: 'Pratinjau' }).click()
  await expect(dialog.locator('del')).toHaveText('$0.9000')
  await expect(dialog.getByText('$1.2000', { exact: true })).toHaveText('$1.2000')
  await dialog.getByRole('button', { name: 'Simpan' }).click()
  await expect(dialog.getByRole('status')).toContainText('1 diperbarui')
})

test('stale: pratinjau ulang mempertahankan isian', async ({ page, context }) => {
  const dialog = await manual(page, '1.30', '11')
  const preview = dialog.getByRole('button', { name: 'Pratinjau' })
  const save = dialog.getByRole('button', { name: 'Simpan' })
  await preview.click()
  await expect(save).toBeEnabled()
  const other = await manual(await context.newPage(), '1.00')
  await other.getByRole('button', { name: 'Pratinjau' }).click()
  await other.getByRole('button', { name: 'Simpan' }).click()
  await expect(other.getByRole('status')).toContainText('Tersimpan')
  await save.click()
  await expect(dialog.getByRole('alert')).toContainText('pratinjau ulang')
  await expect(save).toBeDisabled()
  await expect(dialog.getByLabel('Nominal (USD)')).toHaveValue('1.30')
  await preview.click()
  await expect(dialog.locator('del')).toHaveText('$1.0000')
  await expect(save).toBeEnabled()
})

async function image(page: Page) {
  const encoded = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 900; canvas.height = 420
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 900, 420)
    ctx.font = '42px Arial'; ctx.fillStyle = 'black'
    ctx.fillText('Wallet', 50, 80)
    ctx.fillText('Username: DifferentUser', 50, 165)
    ctx.fillText('Balance $2.2752', 50, 250)
    ctx.fillText('private@example.test', 50, 335)
    return canvas.toDataURL().split(',')[1]
  })
  return { name: 'wallet.png', mimeType: 'image/png', buffer: Buffer.from(encoded, 'base64') }
}

test('profile_mismatch', async ({ page }) => {
  const dialog = await manual(page, '1.20')
  await dialog.getByRole('button', { name: /Gambar/ }).click()
  await dialog.locator('input[type=file]').setInputFiles(await image(page))
  await expect(dialog.getByRole('alert')).toContainText('Profil tidak cocok', { timeout: 20000 })
  await expect(dialog.getByRole('button', { name: 'Pratinjau' })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: 'Simpan' })).toBeDisabled()
  await expect(dialog).not.toContainText('private@example.test')
})

test('ocr_offline: batal mempertahankan draft manual', async ({ page, baseURL }) => {
  const unexpected: string[] = []
  await page.route(/^https?:/, route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== baseURL || req.postDataBuffer()?.length || url.search.includes('DifferentUser')) {
      unexpected.push(req.method()); return route.abort()
    }
    return route.continue()
  })
  const dialog = await manual(page, '0.0019')
  await dialog.getByRole('button', { name: /Gambar/ }).click()
  await dialog.locator('input[type=file]').setInputFiles(Array(6).fill(await image(page)))
  await dialog.getByRole('button', { name: 'Batal OCR' }).click()
  await dialog.getByRole('button', { name: 'Manual' }).click()
  await expect(dialog.getByLabel('Nominal (USD)')).toHaveValue('0.0019')
  expect(unexpected).toEqual([])
})
