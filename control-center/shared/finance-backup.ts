import { unzipSync, zipSync } from 'fflate'
import { z } from 'zod'

export const maxBackup = 32 * 1024 * 1024
export const partSize = 512 * 1024
export const maxArchive = maxBackup + 16384
export const manifestSchema = z
  .strictObject({
    version: z.literal(2),
    parts: z
      .array(
        z.strictObject({
          index: z.int().nonnegative(),
          bytes: z.int().positive().max(partSize),
          sha256: z.string().regex(/^[a-f0-9]{64}$/),
        }),
      )
      .min(1)
      .max(maxBackup / partSize),
  })
  .refine(
    (m) =>
      m.parts.every((p, i) => p.index === i) &&
      m.parts.reduce((n, p) => n + p.bytes, JSON.stringify(m).length) <= maxBackup,
  )

export type Manifest = z.infer<typeof manifestSchema>
export type RestorePreview = {
  ticket: string | null
  counts: Record<string, number>
  conflicts: string[]
  version: 1 | 2
  owners: string[]
  targets: { id: string; alias: string; username: string }[]
}

export function chunks(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > maxBackup) throw new Error('Ukuran cadangan tidak valid.')
  return Array.from({ length: Math.ceil(bytes.length / partSize) }, (_, i) =>
    bytes.subarray(i * partSize, (i + 1) * partSize),
  )
}

// Legacy JSON travels through the same bounded transport as a v2 payload.
export async function splitBackup(bytes: Uint8Array) {
  const parts = chunks(bytes)
  const manifest = manifestSchema.parse({
    version: 2,
    parts: await Promise.all(
      parts.map(async (part, index) => {
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(part)))
        return {
          index,
          bytes: part.length,
          sha256: Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join(''),
        }
      }),
    ),
  })
  return { manifest, parts }
}

const partName = (index: number) => `part-${index}.json`

// A deterministic STORE-only ZIP has no inflater or unbounded output buffers.
// Re-encoding also verifies local headers, CRCs and the entire central directory.
export function writeArchive(manifest: Manifest, parts: Uint8Array[]) {
  const files: Record<string, Uint8Array> = {
    'manifest.json': new TextEncoder().encode(JSON.stringify(manifest)),
  }
  parts.forEach((part, index) => {
    files[partName(index)] = part
  })
  return zipSync(files, { level: 0, mtime: new Date(2000, 0, 1) })
}

export function readArchive(bytes: Uint8Array) {
  const invalid = () => {
    throw new Error('Arsip ZIP rusak atau tidak didukung.')
  }
  if (bytes.length > maxArchive) invalid()
  let total = 0,
    count = 0
  const files = unzipSync(bytes, {
    filter(entry) {
      total += entry.size
      if (
        entry.compression !== 0 ||
        entry.size !== entry.originalSize ||
        total > maxBackup ||
        entry.size > partSize ||
        count > maxBackup / partSize ||
        entry.name !== (count === 0 ? 'manifest.json' : partName(count - 1))
      )
        invalid()
      count++
      return true
    },
  })
  const manifest = manifestSchema.parse(
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(files['manifest.json'])),
  )
  if (count !== manifest.parts.length + 1) invalid()
  const parts = manifest.parts.map(({ index, bytes }) => {
    const part = files[partName(index)]
    if (part?.length !== bytes) invalid()
    return part
  })
  const canonical = writeArchive(manifest, parts)
  if (canonical.length !== bytes.length || canonical.some((b, i) => b !== bytes[i])) invalid()
  return { manifest, parts }
}
