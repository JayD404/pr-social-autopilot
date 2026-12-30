import { expect, test } from '@playwright/test'

test('ocr_offline: three synthetic screenshots stay in the browser', async ({ page, context, baseURL }) => {
  const assets = new Set<string>()
  let forbidden = 0
  await context.route(/^https?:/, route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== baseURL || request.method() !== 'GET' || /private|synthetic|data:image/i.test(url.href)) {
      forbidden++
      return route.abort()
    }
    if (url.pathname.startsWith('/ocr/')) assets.add(url.pathname)
    return route.continue()
  })
  await page.goto('/')
  await page.getByRole('button', { name: /Perbarui Data/i }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Gambar (OCR)' }).click()
  const images = await page.evaluate(() => [
    ['My Tasks', 'All Tasks 9,036', 'Today $0.0019'],
    ['Wallet', 'Balance $2.2752', 'Refund -$0.0862'],
    ['Profile', 'Approval Rate 99.3%', 'Email private@example.test'],
  ].map(lines => {
    const canvas = document.createElement('canvas')
    canvas.width = 960
    canvas.height = 260
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = 'black'
    ctx.font = '48px Arial'
    lines.forEach((line, i) => ctx.fillText(line, 40, 70 + i * 74))
    return canvas.toDataURL().split(',')[1]
  }))
  await dialog.locator('input[type=file][multiple]').setInputFiles(images.map((data, i) => ({
    name: `synthetic-${i}.png`, mimeType: 'image/png', buffer: Buffer.from(data, 'base64'),
  })))
  for (const value of ['9036', '0.0019', '2.2752', '-0.0862', '99.3']) {
    await expect(dialog.locator(`input[value="${value}"]`).first()).toBeVisible({ timeout: 20_000 })
  }
  expect(await dialog.innerHTML()).not.toContain('private@example.test')
  expect(assets).toEqual(new Set(['/ocr/worker.min.js', '/ocr/tesseract-core-lstm.wasm.js', '/ocr/eng.traineddata.gz']))
  expect(forbidden).toBe(0)
})
