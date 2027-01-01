import { readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { pagePaths } from '../shared/pages.ts'

const protectedPaths = [...Object.values(pagePaths), '/api/snapshot', '/api/events', '/api/backup', '/api/operations', '/api/notifications']
const probe = z.object({ anonymous: z.union([z.literal(401), z.literal(403)]), authenticated: z.literal(200) })
const evidence = z.object({ productionAuthVerified: z.literal(true), probes: z.record(z.string(), z.unknown()) })
class ReleaseError extends Error {}

function contains(root: string, file: string) {
  const path = relative(root, file)
  return !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`)
}

function checkBundle(directory: string, label: string) {
  try {
    const root = realpathSync(directory)
    function asset(name: string) {
      const file = realpathSync(join(root, name))
      if (!contains(root, file)) throw new Error()
      const stat = statSync(file)
      if (!stat.isFile() || !stat.size) throw new Error()
      return file
    }
    const html = readFileSync(asset('index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '')
    let entry = false
    for (const [, tag, attr, url] of html.matchAll(/<(script|link|img)\b[^>]*?\s(src|href)\s*=\s*["']([^"']*)["']/gi)) {
      const name = url.split(/[?#]/)[0].replace(/^\//, '')
      if (!/^[\w./-]+$/.test(name) || name.startsWith('/') || name.split('/').includes('..')) throw new Error()
      asset(name)
      if (tag.toLowerCase() === 'script' && attr.toLowerCase() === 'src' && name.endsWith('.js')) entry = true
    }
    if (!entry) throw new Error()
    return root
  } catch {
    throw new ReleaseError(`${label}: invalid index.html or missing, empty or unsafe asset`)
  }
}

export function checkRelease(stage: string, rollback: string, report: unknown) {
  const candidate = checkBundle(stage, 'Stage')
  const previous = checkBundle(rollback, 'Rollback')
  if (contains(candidate, previous) || contains(previous, candidate)) throw new ReleaseError('Rollback must be independent of stage')
  const result = evidence.safeParse(report)
  if (!result.success) throw new ReleaseError('Missing production auth verification or probe evidence')
  for (const path of protectedPaths) {
    if (!probe.safeParse(result.data.probes[path]).success) throw new ReleaseError(`Missing or failed protected route probe: ${path}`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [stage, rollback, file] = process.argv.slice(2)
  try {
    if (!stage || !rollback || !file) throw new ReleaseError('Usage: node scripts/check-release.ts STAGE ROLLBACK EVIDENCE.json')
    const report: unknown = JSON.parse(readFileSync(file, 'utf8'))
    checkRelease(stage, rollback, report)
    console.log('Offline release checks passed; nothing deployed.')
  } catch (error) {
    console.error(error instanceof ReleaseError ? error.message : 'Cannot read release evidence JSON')
    process.exitCode = 1
  }
}
