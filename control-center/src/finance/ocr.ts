import { extract, markConflicts, type Candidate, type Line } from './extract'
export type { Candidate } from './extract'

const invalid = 'Gunakan gambar PNG, JPEG, atau WebP statis yang valid.'
function checkSize(w: number, h: number) {
  if (!w || !h || w * h > 12_000_000) throw new Error('Dimensi gambar tidak valid (maksimum 12 MP).')
}

export function checkImage(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (i: number) => view.getUint32(i)
  const end = bytes.length
  if (
    end >= 24 &&
    tag(0) === 0x89504e47 &&
    tag(4) === 0x0d0a1a0a &&
    tag(8) === 13 &&
    tag(12) === 0x49484452
  )
    return checkSize(tag(16), tag(20))

  if (bytes[0] === 255 && bytes[1] === 216) {
    // Locate the first frame header; never scan arbitrary bytes inside metadata or entropy data.
    let i = 2
    while (i + 4 <= end && bytes[i] === 255) {
      while (bytes[i] === 255) i++
      if (i + 3 > end) break
      const marker = bytes[i++]
      const size = view.getUint16(i)
      if (size < 2 || i + size > end || marker === 0xda || marker === 0xd9) break
      if ([0xc0, 0xc1, 0xc2].includes(marker) && size >= 11)
        return checkSize(view.getUint16(i + 5), view.getUint16(i + 3))
      i += size
    }
  }

  if (
    end >= 25 &&
    tag(0) === 0x52494646 &&
    tag(8) === 0x57454250 &&
    view.getUint32(4, true) + 8 === end
  ) {
    for (let i = 12; i + 8 <= end;) {
      const size = view.getUint32(i + 4, true),
        p = i + 8
      if (p + size > end) break
      if (tag(i) === 0x56503858) {
        // VP8X canvas, followed by VP8 or VP8L frame
        if (size !== 10 || bytes[p] & 2) break
        const u24 = (n: number) => view.getUint16(n, true) + bytes[n + 2] * 65536
        checkSize(u24(p + 4) + 1, u24(p + 7) + 1)
      } else if (tag(i) === 0x5650384c && size >= 5 && bytes[p] === 47) {
        const bits = view.getUint32(p + 1, true)
        return checkSize((bits & 16383) + 1, ((bits >>> 14) & 16383) + 1)
      } else if (tag(i) === 0x56503820 && size >= 10 && (tag(p + 2) & 0xffffff) === 0x9d012a) {
        return checkSize(view.getUint16(p + 6, true) & 16383, view.getUint16(p + 8, true) & 16383)
      }
      i = p + size + (size % 2)
    }
  }
  throw new Error(invalid)
}

async function raster(file: File, signal: AbortSignal) {
  checkImage(new Uint8Array(await file.arrayBuffer()))
  signal.throwIfAborted()
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  try {
    signal.throwIfAborted()
    const { width, height } = bitmap
    checkSize(width, height)
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error(invalid)
    context.drawImage(bitmap, 0, 0)
    const png = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(invalid)))),
    )
    return { width, height, image: new Uint8Array(await png.arrayBuffer()) }
  } finally {
    bitmap.close()
    canvas.width = canvas.height = 0
  }
}

type Recognition = { blocks: { paragraphs: { lines: Line[] }[] }[] | null }

export async function scan(
  files: File[],
  referenceDate: string,
  signal: AbortSignal,
  progress: (n: number) => void,
): Promise<Candidate[]> {
  signal.throwIfAborted()
  if (!files.length || files.length > 6) throw new Error('Pilih 1–6 gambar.')
  if (files.some((file) => file.size > 8 * 1024 * 1024)) throw new Error('Maksimum 8 MiB per gambar.')
  const rows: Candidate[] = []
  let worker: Worker | undefined
  let completed = 0
  const failure = new Error('OCR lokal gagal. Coba lagi atau isi secara manual.')

  // Own the worker from startup: createWorker() only exposes terminate after language init.
  // Tesseract.js worker packets are strictly sequential, with one outstanding job at a time.
  function run<T = void>(
    worker: Worker,
    action: string,
    payload: object,
    transfer: Transferable[] = [],
  ) {
    signal.throwIfAborted()
    const jobId = `${action}-${completed}`
    let abort: () => void
    return new Promise<T>((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      worker.onerror = worker.onmessageerror = () => reject(failure)
      worker.onmessage = ({ data: message }) => {
        if (message.jobId !== jobId) return
        if (message.status === 'resolve') resolve(message.data)
        else if (message.status === 'reject') reject(failure)
        else if (message.data?.status === 'recognizing text')
          progress((completed + message.data.progress) / files.length)
      }
      worker.postMessage({ workerId: 'local', jobId, action, payload }, transfer)
    }).finally(() => signal.removeEventListener('abort', abort))
  }
  try {
    progress(0)
    for (const file of files) {
      signal.throwIfAborted()
      const { image, width, height } = await raster(file, signal)
      signal.throwIfAborted()
      if (!worker) {
        worker = new Worker('/ocr/worker.min.js')
        await run(worker, 'load', {
          options: { corePath: '/ocr/tesseract-core-lstm.wasm.js', lstmOnly: true },
        })
        await run(worker, 'loadLanguage', {
          langs: 'eng',
          options: { langPath: '/ocr', cacheMethod: 'none', lstmOnly: true },
        })
        await run(worker, 'initialize', { langs: 'eng', oem: 1, config: {} })
      }
      const result = await run<Recognition>(
        worker,
        'recognize',
        {
          image,
          options: {},
          output: { blocks: true, text: false },
        },
        [image.buffer],
      )
      const lines = result.blocks?.flatMap((b) => b.paragraphs.flatMap((p) => p.lines)) ?? []
      rows.push(...extract(lines, referenceDate, width, height))
      progress(++completed / files.length)
    }
    signal.throwIfAborted()
    if (!rows.length) throw failure
    return markConflicts(rows)
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof Error && (error.message === invalid || error.message.includes('12 MP')))
      throw error
    throw failure
  } finally {
    worker?.terminate()
  }
}
