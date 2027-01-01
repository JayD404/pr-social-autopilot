import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { spawn } from 'node:child_process'
import { decodeChunk, readHost } from '../server/sources.ts'

vi.mock('node:child_process', () => ({ spawn: vi.fn() }))
const target = { alias: 'local-box', kind: 'instabox' } as const
const aws = { alias: 'local-aws', kind: 'lightsail' } as const
const signal = new AbortController().signal
const secret = 'SECRET_CANARY'
const stamp = '[2026-12-30 10:00:00] '
const metrics = { cpuTotal: 120, cpuIdle: 80, ram: 50, disk: 40, uptime: 300 }
const file = (text: string, inode = '123', start = 0) => ({
  running: true, inode, start, data: Buffer.from(text).toString('base64'),
})

function reply(sources: object, code = 0, memory?:object) {
  let script = ''
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), kill: vi.fn(),
  })
  child.stdin.on('data', chunk => { script += chunk })
  vi.mocked(spawn).mockImplementationOnce(() => {
    queueMicrotask(() => {
      child.stdout.end(JSON.stringify({ ...metrics, sources, memory }))
      child.emit('close', code)
    })
    return child as unknown as ReturnType<typeof spawn>
  })
  return () => script
}

beforeEach(() => { vi.stubEnv('CONTROL_CENTER_ALIASES', 'lightsail:local-aws, instabox:local-box') })
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })

it.each(['foreign', '-oProxyCommand=x', 'local-box\n', 'local-aws'])('rejects %j before spawn', async alias => {
  await expect(readHost({ ...target, alias }, {}, signal)).rejects.toThrow()
  expect(spawn).not.toHaveBeenCalled()
})

it.each(['local-box', 'instabox:local-box,lightsail:local-box', 'instabox:local-box,lightsail:LOCAL-BOX',
  'instabox:local-box,other', 'invalid:local-box', ''])('rejects unsafe configuration %j before spawn', async entries => {
  vi.stubEnv('CONTROL_CENTER_ALIASES', entries)
  await expect(readHost(target, {}, signal)).rejects.toThrow('Alias SSH tidak diizinkan')
  expect(spawn).not.toHaveBeenCalled()
})

it('retains incomplete UTF-8 until the next read and counts bytes', () => {
  expect(decodeChunk(Buffer.from('ok\nx'), 0)).toEqual({ lines: ['ok'], next: 3 })
  const bytes = Buffer.from('é\n🌳\n')
  expect(decodeChunk(bytes.subarray(0, 5), 20)).toEqual({ lines: ['é'], next: 23 })
  expect(decodeChunk(bytes.subarray(3), 23)).toEqual({ lines: ['🌳'], next: 28 })
})

it('validates memory and only labels explicit source-specific account conditions', async () => {
  const memory = {total:1024, used:512, swapTotal:256, swapUsed:0}
  reply({jigs:file('account restricted\nno challenge required\n'),jokowis:file('challenge required\n')},0,memory)
  const reading = await readHost(target,{},signal)
  expect(reading.memory).toEqual(memory)
  expect(reading.sources.jigs.events.map(e=>e.message)).toEqual(['Restricted · akun dibatasi','Periksa login atau verifikasi'])
  expect(reading.sources.jokowis.events[0].message).toContain('Challenge')
  reply({},0,{...memory, swapUsed:999})
  await expect(readHost(target,{},signal)).rejects.toThrow('Data metrik tidak valid')
})

it('isolates profiles, hides arbitrary text and counts only explicit review outcomes', async () => {
  const script = reply({ jigs: file(`${stamp}  - follow ${secret} -> review (followed, sent-for-review)\n${secret}\n`),
    jokowis: file(`${stamp}call 1: completed=1 stopReason=pr-login next=stop elapsedMs=40\n${stamp}  log: cooldown from panel, wait 2400s\n`, '456') })
  const result = await readHost(target, {}, signal)
  expect(result).toMatchObject(metrics)
  expect(result.sources.jigs.events.map(e => e.type)).toEqual(['review', 'other'])
  expect(result.sources.jokowis.events).toMatchObject([{ type: 'warning' }, { type: 'wait', waitSeconds: 2400 }])
  expect(result.sources.jigs.events[0].at).toBe(Date.UTC(2026, 11, 30, 10))
  expect(JSON.stringify(result)).not.toContain(secret)
  expect(script()).not.toContain('runner.log')
  expect(script()).toContain('runner-jokowis.nohup.log')
  expect(spawn).toHaveBeenCalledWith('ssh', expect.arrayContaining(['-oBatchMode=yes', '-oStrictHostKeyChecking=yes']), expect.objectContaining({ shell: false, timeout: 12000 }))
})

it('marks rotation and missing files without losing the missing cursor', async () => {
  reply({ jigs: file('call 1: completed=1\n', '789'), jokowis: { running: null } })
  const result = await readHost(target, { jigs: '123:9', jokowis: '456:5' }, signal)
  expect(result.sources.jigs.gap).toBe(true)
  expect(result.sources.jokowis).toMatchObject({ gap: true, running: null })
  expect(result.sources.jokowis.events).toMatchObject([{ type: 'error', message: 'Berkas log profil tidak tersedia' }])
  expect(result.cursors).toEqual({ jigs: '789:20', jokowis: '456:5' })
})

it('skips a truncated first record and never interpolates an invalid cursor', async () => {
  const script = reply({ jigs: file('partial\ncall 1: completed=1\nunfinished', '123', 90) })
  const result = await readHost(target, { jigs: `123:0;${secret}` }, signal)
  expect(script()).not.toContain(secret)
  expect(result.sources.jigs.gap).toBe(true)
  expect(result.sources.jigs.events.map(e => e.id)).toEqual(['jigs:123:98'])
  expect(result.cursors.jigs).toBe('123:118')
})

it('changes generation on same-inode replacement and retains it on append', async () => {
  const line = 'call 1: completed=1\n'
  const marker = 'a'.repeat(32)
  reply({ jigs: { ...file(line), marker } })
  const before = await readHost(target, {}, signal)
  const script = reply({ jigs: { ...file(line), marker, reset: true } })
  const after = await readHost(target, before.cursors, signal)
  expect(script()).toContain(before.cursors.jigs)
  expect(after.sources.jigs.gap).toBe(true)
  expect(after.sources.jigs.events[0].id).not.toBe(before.sources.jigs.events[0].id)
  expect(after.cursors.jigs).toBe(`123:20:1:${marker}`)
  reply({ jigs: { ...file(line, '123', 20), marker } })
  const append = await readHost(target, after.cursors, signal)
  expect(append.sources.jigs.gap).toBeUndefined()
  expect(append.sources.jigs.events[0].id).toBe('jigs:123:1:20')
})

it('accepts runner wait notes only, bounded to one day', async () => {
  const notes = ['wait 5000s', 'log: timer=99h', 'log: start 429, wait 86401s',
    'log: foo | scan 429, wait 86400s', 'log: no tasks available, wait 55s (limit timer) then refresh (2)',
    'log: burst rest 42s after 3 tasks']
  reply({ jigs: file(notes.map(note => stamp + note + '\n').join('')) })
  const result = await readHost(target, {}, signal)
  expect(result.sources.jigs.events.map(e => e.waitSeconds)).toEqual([undefined, undefined, undefined, 86400, 55, 42])
})

it('uses exclusive journal positions and ignores replayed records across repeated calls', async () => {
  const cursor = (i: number) => `s=${'a'.repeat(32)};i=${i};b=${'b'.repeat(32)};m=10;t=10;x=10`
  const lines = ['prior', 'call 1: completed=1', 'mode: run | headless=true', 'call 1: completed=1']
    .map((MESSAGE, i) => JSON.stringify({ MESSAGE, __CURSOR: cursor(i), __REALTIME_TIMESTAMP: '1798624800000000' }))
  const script = reply({ gibrans: { running: true, data: Buffer.from(lines.join('\n') + '\n').toString('base64') } })
  const result = await readHost(aws, { gibrans: cursor(0) }, signal)
  const events = result.sources.gibrans.events
  expect(events.map(e => e.type)).toEqual(['activity', 'restart', 'activity'])
  expect(new Set(events.map(e => e.id)).size).toBe(3)
  expect(result.cursors.gibrans).toBe(cursor(3))
  expect(script()).toContain('prsocial-gibrans.service')
  expect(script()).toContain('--after-cursor')
  expect(script()).not.toContain('nohup')
})

it('advances past omitted oversized journal messages and handles empty incremental reads', async () => {
  const row = { __CURSOR: 'i=23;s=deadbeef;p=1', __REALTIME_TIMESTAMP: '1798624800000000', MESSAGE: null }
  const data = Buffer.from(JSON.stringify(row) + '\n').toString('base64')
  reply({ gibrans: { running: true, data } })
  const after = await readHost(aws, {}, signal)
  expect(after.sources.gibrans).toMatchObject({ gap: true, events: [] })
  expect(after.cursors.gibrans).toBe(row.__CURSOR)
  const script = reply({ gibrans: { running: true, data: '' } })
  const idle = await readHost(aws, after.cursors, signal)
  expect(script()).toContain(row.__CURSOR)
  expect(idle.sources.gibrans).toEqual({ running: true, events: [] })
  expect(idle.cursors).toEqual(after.cursors)
})

it('does not surface SSH output on failure', async () => {
  reply({ secret }, 255)
  await expect(readHost(target, {}, signal)).rejects.toThrow(/^Koneksi SSH gagal$/)
})
