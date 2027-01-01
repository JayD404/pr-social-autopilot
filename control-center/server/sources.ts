import { z } from 'zod'
import type { CursorMap, Reading, Target } from '../shared/telemetry.ts'
import { parseEvent } from './parse.ts'
import { collect } from './ssh.ts'

const limit = 65536
const fileCursor = /^\d{1,20}:\d{1,16}(?::\d{1,12}:[a-f0-9]{32})?$/
// systemd may reorder, omit or extend cursor fields between versions.
const journalCursor = /^[a-z]=[a-f0-9]{1,64}(?:;[a-z]=[a-f0-9]{1,64}){1,15}$/i

export function decodeChunk(bytes: Uint8Array, position: number) {
  const end = bytes.lastIndexOf(10) + 1
  const lines = end ? Buffer.from(bytes.subarray(0, end - 1)).toString('utf8').split('\n') : []
  return { lines, next: position + end }
}

// One SSH session, no remote files. Only validated positions vary between polls.
const metrics = `
import base64, json, os, stat, subprocess
limit = ${limit}
def encode(data):
    return base64.b64encode(data).decode('ascii')
def running(args):
    try:
        status = subprocess.call(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return {0: True, 1: False}.get(status)
    except OSError:
        return None
cpu = list(map(int, open('/proc/stat').readline().split()[1:9]))
mem = {line.split(':')[0]: int(line.split()[1]) for line in open('/proc/meminfo')}
disk = subprocess.check_output(['df','-P','/']).splitlines()[-1].split()[4]
result = dict(cpuTotal=sum(cpu), cpuIdle=sum(cpu[3:5]),
              ram=100*(1-mem['MemAvailable']/mem['MemTotal']), disk=int(disk[:-1]),
              uptime=float(open('/proc/uptime').read().split()[0]), sources={})
if 'SwapTotal' in mem and 'SwapFree' in mem:
    result['memory'] = dict(total=mem['MemTotal']*1024, used=(mem['MemTotal']-mem['MemAvailable'])*1024,
                            swapTotal=mem['SwapTotal']*1024, swapUsed=(mem['SwapTotal']-mem['SwapFree'])*1024)
`

const files = String.raw`
import hashlib
def marker(data):
    return hashlib.sha256(data[-64:]).hexdigest()[:32]

def profile(name, filename, pattern):
    source = dict(running=running(['pgrep','-f',pattern]))
    result['sources'][name] = source
    try:
        path = os.path.expanduser('~/pr-social-autopilot/'+filename)
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, 'rb', buffering=0) as f:
            info = os.fstat(f.fileno())
            if not stat.S_ISREG(info.st_mode):
                return
            inode = str(info.st_ino)
            old, offset, *extra = previous.get(name, '0:0').split(':')
            offset = int(offset)
            continuous = old == inode and offset <= info.st_size
            prefix = b''
            if continuous and offset:
                prefix = os.pread(fd, min(offset,64), max(0,offset-64))
                if extra and marker(prefix) != extra[1]:
                    continuous = False
            budget = limit-len(prefix)-64
            start = max(offset if continuous else 0, info.st_size-budget)
            f.seek(start)
            data = f.read(budget)
            end = data.rfind(b'\n')+1
            before = prefix if continuous and start == offset else b''
            if not before and start and end < 64:
                before = os.pread(fd, min(start,64), max(0,start-64))
            source.update(inode=inode, start=start, data=encode(data),
                          marker=marker(before+data[:end]), reset=not continuous and name in previous)
    except OSError:
        pass
profile('jigs','runner.nohup.log',r'^node runner\.js( --profile profile-prsocial)?( --state state-prsocial\.json)?$')
profile('jokowis','runner-jokowis.nohup.log',r'^node runner\.js --profile profile-akun3( --state state-jokowis\.json)?$')
`

const journal = `
unit = 'prsocial-gibrans.service'
source = dict(running=None)
result['sources']['gibrans'] = source
try:
    state = subprocess.check_output(['systemctl','show','-p','ActiveState','--value',unit]).strip()
    source['running'] = {b'active': True, b'inactive': False, b'failed': False}.get(state)
except (OSError, subprocess.CalledProcessError):
    pass
try:
    cursor = previous.get('gibrans')
    args = ['journalctl','--no-pager','-u',unit,'-o','json','--output-fields=MESSAGE']
    args += ['--after-cursor',cursor] if cursor else ['-n','81']
    # Without --all, journalctl omits fields larger than 4096 bytes but still
    # returns the cursor. Never send a partial JSON record to the decoder.
    with subprocess.Popen(args, stdout=subprocess.PIPE) as p:
        data = bytearray()
        for index in range(81):
            row = p.stdout.readline(limit-2048-len(data))
            if not row and len(data) < limit-2048:
                break
            if index == 80 or not row.endswith(b'\\n'):
                source['gap'] = True
                p.kill()
                break
            data.extend(row)
        if p.wait() == 0 or source.get('gap'):
            source['data'] = encode(data)
    if source.get('gap') and not data:
        # An oversized first record must not pin the cursor indefinitely.
        args[args.index('--output-fields=MESSAGE')] = '--output-fields=__CURSOR'
        with subprocess.Popen(args, stdout=subprocess.PIPE) as p:
            row = p.stdout.readline(2048)
            p.kill()
            if row.endswith(b'\\n'):
                source['data'] = encode(row)
except OSError:
    pass
`

const balances = String.raw`
result['balances'] = {}
try:
    import glob
    base = os.path.expanduser('~/pr-social-autopilot')
    for path in sorted(glob.glob(base + '/balance-*.json'))[:100]:
        try:
            info = os.stat(path)
            if not stat.S_ISREG(info.st_mode) or info.st_size > 4096:
                continue
            with open(path, 'r', encoding='utf-8') as fh:
                row = json.load(fh)
            if not isinstance(row, dict):
                continue
            username = row.get('username')
            amount = row.get('balance')
            status = row.get('status')
            checked = row.get('checkedAt')
            if not isinstance(username, str) or not (1 <= len(username) <= 100):
                continue
            if not isinstance(amount, str) or len(amount) > 40:
                continue
            if status not in ('active', 'suspicious', 'restricted', 'unknown'):
                status = 'unknown'
            if not isinstance(checked, (int, float)) or isinstance(checked, bool) or checked < 0 or checked > 10**15:
                continue
            result['balances'][username] = dict(username=username, balance=amount, status=status, checkedAt=int(checked))
        except (OSError, ValueError, TypeError):
            continue
except OSError:
    pass
`

const percent = z.number().min(0).max(100)
const sourceSchema = z.object({
  running: z.boolean().nullable(), data: z.base64().max(87384).optional(),
  inode: z.string().regex(/^\d{1,20}$/).optional(), start: z.int().nonnegative().optional(),
  marker: z.string().regex(/^[a-f0-9]{32}$/).optional(), reset: z.boolean().optional(), gap: z.boolean().optional(),
})
const response = z.object({
  memory: z.object({
    total: z.int().positive(), used: z.int().nonnegative(),
    swapTotal: z.int().nonnegative(), swapUsed: z.int().nonnegative(),
  }).refine(m => m.used <= m.total && m.swapUsed <= m.swapTotal).optional(),
  cpuTotal: z.int().positive(), cpuIdle: z.int().nonnegative(), ram: percent, disk: percent,
  uptime: z.number().nonnegative(), sources: z.record(z.string(), sourceSchema),
  balances: z.record(z.string(), z.object({
    username: z.string().trim().min(1).max(100),
    balance: z.string().regex(/^\d{1,12}(?:\.\d{1,8})?$/),
    status: z.enum(['active', 'suspicious', 'restricted', 'unknown']),
    checkedAt: z.number().int().nonnegative(),
  })).optional(),
})

function parseJournal(bytes: Buffer, previous: string | undefined, source: Reading['sources'][string]) {
  const { lines, next } = decodeChunk(bytes, 0)
  if (next < bytes.length) source.gap = true
  let cursor = previous
  const seen = new Set([previous])
  for (const line of lines) {
    try {
      const entry = JSON.parse(line)
      const at = Math.floor(Number(entry.__REALTIME_TIMESTAMP) / 1000)
      const id = entry.__CURSOR
      if (typeof id !== 'string' || !journalCursor.test(id)) throw new Error()
      if (seen.has(id)) continue
      seen.add(id)
      cursor = id
      if (!Number.isSafeInteger(at) || typeof entry.MESSAGE !== 'string') throw new Error()
      source.events.push(parseEvent(`gibrans:${id}`, entry.MESSAGE, at))
    } catch { source.gap = true }
  }
  return cursor
}

export async function readHost(target: Target, previous: CursorMap, signal: AbortSignal): Promise<Reading> {
  const aws = target.kind === 'lightsail'
  const keys = aws ? ['gibrans'] : ['jigs', 'jokowis']
  const cursors: CursorMap = {}
  for (const key of keys) {
    const value = previous[key]
    if (typeof value === 'string' && (aws ? journalCursor : fileCursor).test(value)) cursors[key] = value
  }
  const script = `${metrics}\nprevious = ${JSON.stringify(cursors)}\n${aws ? journal : files}\n${balances}\nprint(json.dumps(result))\n`
  const output = await collect(target, script, signal)
  let raw: z.infer<typeof response>
  try { raw = response.parse(JSON.parse(output)) }
  catch { throw new Error('Data metrik tidak valid') }

  const sources: Reading['sources'] = {}
  for (const key of keys) {
    const input = raw.sources[key]
    const source: Reading['sources'][string] = { running: input?.running ?? null, events: [] }
    sources[key] = source
    if (input?.data === undefined) {
      source.gap = true
      source.events.push({ id: `${key}:unavailable`, at: Date.now(), type: 'error', level: 'error',
        message: aws ? 'Jurnal layanan tidak tersedia' : 'Berkas log profil tidak tersedia' })
      continue
    }
    const bytes = Buffer.from(input.data, 'base64')
    if (bytes.length > limit) throw new Error('Batas log terlampaui')
    if (aws) {
      if (input.gap) source.gap = true
      const cursor = parseJournal(bytes, cursors[key], source)
      if (cursor) cursors[key] = cursor
      continue
    }
    const { start, inode } = input
    if (start === undefined || !inode) throw new Error('Posisi log tidak valid')
    const [old, offsetText, generationText] = (cursors[key] ?? `${inode}:0`).split(':')
    const reset = input.reset || old !== inode || start < Number(offsetText)
    const generation = Number(generationText ?? 0) + (reset ? 1 : 0)
    const skipped = reset || start !== Number(offsetText)
    if (skipped) source.gap = true
    const { lines, next } = decodeChunk(bytes, start)
    if (skipped && start > 0 && !lines.length) continue
    const prefix = generation ? `${key}:${inode}:${generation}` : `${key}:${inode}`
    let offset = start
    for (const line of lines) {
      if (!(skipped && start > 0 && offset === start)) {
        source.events.push(parseEvent(`${prefix}:${offset}`, line))
      }
      offset = start + bytes.indexOf(10, offset - start) + 1
    }
    cursors[key] = `${inode}:${next}` + (input.marker ? `:${generation}:${input.marker}` : '')
  }
  return { ...raw, sources, cursors, balances: raw.balances ?? {} }
}
