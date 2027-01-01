import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { pagePaths } from '../shared/pages.ts'
import { checkRelease } from '../scripts/check-release.ts'

let root: string, stage: string, rollback: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'release-'))
  stage = join(root, 'stage')
  rollback = join(root, 'rollback')
  for (const dir of [stage, rollback]) {
    mkdirSync(join(dir, 'assets'), { recursive: true })
    writeFileSync(join(dir, 'index.html'), `<script src="/assets/app.js"></script><link rel="stylesheet" href='/assets/app.css'>`)
    writeFileSync(join(dir, 'assets/app.js'), 'export {}')
    writeFileSync(join(dir, 'assets/app.css'), 'body {}')
  }
})
afterEach(() => rmSync(root, { recursive: true }))

function evidence() {
  const paths = [...Object.values(pagePaths), '/api/snapshot', '/api/events', '/api/backup', '/api/operations', '/api/notifications']
  return {
    productionAuthVerified: true,
    probes: Object.fromEntries(paths.map(path => [path, { anonymous: 401, authenticated: 200 }])),
  }
}

it('accepts separate complete bundles with verified protection', () => {
  const report = evidence()
  report.probes['/'].anonymous = 403
  expect(() => checkRelease(stage, rollback, report)).not.toThrow()
})

it('rejects absent, incomplete or reused rollback trees', () => {
  expect(() => checkRelease(stage, stage, evidence())).toThrow(/rollback/i)
  rmSync(join(rollback, 'assets/app.js'))
  expect(() => checkRelease(stage, rollback, evidence())).toThrow(/rollback/i)
  rmSync(rollback, { recursive: true })
  expect(() => checkRelease(stage, rollback, evidence())).toThrow(/rollback/i)
})

it.each(['index.html', 'assets/app.js', 'assets/app.css'])('requires staged %s', file => {
  rmSync(join(stage, file))
  expect(() => checkRelease(stage, rollback, evidence())).toThrow(/stage/i)
})

it.each(['', '<script src="/../rollback/assets/app.js"></script>', '<h1>Not found</h1>'])('rejects invalid entry HTML', html => {
  writeFileSync(join(stage, 'index.html'), html)
  expect(() => checkRelease(stage, rollback, evidence())).toThrow(/stage/i)
})

it.each([undefined, false, 'true'])('requires explicit production auth evidence', productionAuthVerified => {
  expect(() => checkRelease(stage, rollback, { ...evidence(), productionAuthVerified })).toThrow(/auth/i)
})

it.each([['/settings', 200, 200], ['/api/events', 401, 503], ['/api/snapshot', 302, 200]] as const)(
  'rejects failed protection probes for %s', (path, anonymous, authenticated) => {
    const report = evidence()
    report.probes[path] = { anonymous, authenticated }
    expect(() => checkRelease(stage, rollback, report)).toThrow(path)
  },
)

it('does not silently skip missing probes', () => {
  const report = evidence()
  delete report.probes['/api/backup']
  expect(() => checkRelease(stage, rollback, report)).toThrow('/api/backup')
})
