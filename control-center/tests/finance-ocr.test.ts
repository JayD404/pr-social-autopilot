import { expect, test, vi } from 'vitest'
import { extract, type Line } from '../src/finance/extract'
import { checkImage, scan } from '../src/finance/ocr'

const date = '2026-12-30'
function lines(...texts: string[]): Line[] {
  return texts.map((text, i) => ({ text, confidence: 95, bbox: { x0: 20, x1: 300, y0: 20+i*40, y1: 50+i*40 } }))
}

test('extract_labels', () => {
  const tasks = extract(lines('My Tasks', 'All Tasks 9,036', 'Today 12 tasks $0.0019', 'Like a post $4.00'), date)
  expect(tasks.map(c => c.fields)).toEqual([
    { field: 'total', value: '9036' }, { field: 'todayTasks', value: '12' },
    { date, amount: '0.0019', provisional: 'true' },
  ])
  expect(extract(lines('Wallet', 'Balance', '$2.2752', 'Refund -$0.0862'), date).map(c => c.fields))
    .toMatchObject([{ field: 'balance', value: '2.2752' }, { amount: '-0.0862' }])
  expect(extract(lines('Profile', 'Approval rate 99.3%'), date)[0].fields).toEqual({ field: 'approvalRate', value: '99.3' })
})

test('ambiguous', () => {
  const input = lines('Wallet', 'Balance $1,23', 'Paid out $4', 'In payout $2', 'Dec 30 Earned $1.25')
  input[2].confidence = 84
  input[3].bbox.x0 = 0
  expect(extract(input, date).map(c => c.uncertain)).toEqual([['value'], ['value'], ['value'], ['date']])
  expect(extract(lines('My Tasks', 'Today $1'), '')[0].uncertain).toContain('date')
  expect(extract(lines('Wallet', 'Balance $1', 'Balance $2'), date).map(c => c.uncertain)).toEqual([['value'], ['value']])
})

test('private', () => {
  const result = extract(lines('Wallet', 'Username: demo_7', 'Email private@example.test', 'Security code 123456',
    'Date Amount Method Destination Status', '2026-12-30 $2 PayPal private@example.test Paid'), date)
  expect(result).toMatchObject([{ kind: 'withdrawal', profile: 'demo_7', fields: { masked: expect.stringMatching(/^\*+/) } }])
  expect(JSON.stringify(result)).not.toMatch(/private|example|123456/)
  expect(extract(lines('Profile', 'Username: private@example.test', 'Approved 12', 'Instagram @demo 3 4 Active'), date))
    .toEqual([{ kind: 'stat', fields: { field: 'approved', value: '12' }, uncertain: [] }])
})

test('validates signatures and dimensions before decoding', async () => {
  const png = Uint8Array.of(137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,15,160,0,0,11,184)
  expect(() => checkImage(png)).not.toThrow()
  png[23]++
  expect(() => checkImage(png)).toThrow()
  expect(() => checkImage(png.slice(1))).toThrow()
  expect(() => checkImage(Uint8Array.of(255,216,255,192,0,11,8,0,20,0,30,1,1,17,0))).not.toThrow()
  expect(() => checkImage(Uint8Array.of(82,73,70,70,18,0,0,0,87,69,66,80,86,80,56,76,5,0,0,0,47,1,0,0,0,0))).not.toThrow()
  const file = new File([png], 'private.png')
  const controller = new AbortController()
  await expect(scan(Array(7).fill(file), date, controller.signal, vi.fn())).rejects.toThrow(/6/)
  controller.abort()
  await expect(scan([file], date, controller.signal, vi.fn())).rejects.toMatchObject({ name: 'AbortError' })
})

test('only maps aligned blocks, explicit table columns and dated history', () => {
  const input = lines('Wallet', 'Balance', '$10', 'Yesterday Counting $0.05', '2026-12-28 Earned $0.10')
  input[2].bbox.x0 = 500
  input[2].bbox.x1 = 700
  expect(extract(input, date).map(c => c.fields)).toEqual([
    { date: '2026-12-29', amount: '0.05', provisional: 'true' },
    { date: '2026-12-28', amount: '0.10', provisional: 'false' },
  ])
  expect(extract(lines('Profile', 'Network Handle Followers Tasks Status', 'Instagram @demo 1,200 25 Active'), date))
    .toMatchObject([{ kind: 'linked', fields: { handle: '@demo', followers: '1200', tasks: '25' } }])
})

test.each(['abort', 'error', 'success'])('closes bitmap and worker on %s', async mode => {
  const controller = new AbortController()
  const close = vi.fn(), terminate = vi.fn()
  const file = new File([Uint8Array.of(255,216,255,192,0,11,8,0,20,0,30,1,1,17,0)], 'private.jpg')
  vi.stubGlobal('createImageBitmap', async () => ({ width: 30, height: 20, close }))
  vi.stubGlobal('document', { createElement: () => ({
    getContext: () => ({ drawImage: vi.fn() }), toBlob: (cb: (file: File) => void) => cb(file),
  }) })
  vi.stubGlobal('Worker', class {
    terminate = terminate
    onerror = vi.fn()
    onmessage = vi.fn()
    postMessage({ jobId, action }: { jobId: string; action: string }) {
      if (mode === 'abort') return controller.abort()
      if (mode === 'error') return this.onerror()
      const data = action === 'recognize' ? { blocks: [{ paragraphs: [{ lines: lines('Wallet', 'Balance $2') }] }] } : {}
      this.onmessage({ data: { jobId, status: 'resolve', data } })
    }
  })
  try {
    const progress = vi.fn()
    const result = scan([file, file], date, controller.signal, progress)
    if (mode === 'success') {
      await expect(result).resolves.toHaveLength(2)
      expect(progress.mock.calls).toEqual([[0], [0.5], [1]])
    } else await expect(result).rejects.toThrow(mode === 'abort' ? /abort/i : /OCR lokal/)
    expect(close).toHaveBeenCalledTimes(mode === 'success' ? 2 : 1)
    expect(terminate).toHaveBeenCalledOnce()
  } finally { vi.unstubAllGlobals() }
})
