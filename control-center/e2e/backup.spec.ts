import { readFile } from 'node:fs/promises'
import { test, expect } from '@playwright/test'

test('cadangan v2: tolak arsip terpotong, batalkan, dan pulihkan tanpa SSH', async ({ page, request }) => {
  const headers = { 'X-Playwright': '1' }
  await expect(await request.post('/__test/reset', { headers })).toBeOK()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#settings')
  const download = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Unduh ZIP v2' }).click()
  const buffer = await readFile(await (await download).path())
  const file = page.getByLabel(/Pulihkan ZIP v2/)
  const inspect = page.getByRole('button', { name: 'Pratinjau pemulihan' })
  const archive = { name: 'local.zip', mimeType: 'application/zip', buffer }
  await file.setInputFiles({ ...archive, buffer: buffer.subarray(0, -1) })
  await inspect.click()
  await expect(page.getByText(/Cadangan tidak dapat diperiksa/)).toBeVisible()
  await file.setInputFiles(archive)
  await inspect.click()
  const dialog = page.getByRole('dialog', { name: 'Pratinjau pemulihan v2' })
  await expect(dialog).toBeVisible()
  const cancelled = page.waitForResponse(r => r.url().endsWith('/restore/cancel'))
  await page.keyboard.press('Escape')
  expect((await cancelled).status()).toBe(204)
  await expect(dialog).not.toBeVisible()
  await inspect.click()
  await dialog.getByRole('checkbox').check()
  await dialog.getByRole('button', { name: 'Ganti data lokal' }).click()
  await expect(page.getByText(/Pemulihan selesai/)).toBeVisible()
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true)
  expect(await (await request.get('/__test/ssh', { headers })).json()).toEqual({ sshCalls: 0 })
})
