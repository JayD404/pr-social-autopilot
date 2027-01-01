import { spawn } from 'node:child_process'
import type { Target } from '../shared/telemetry.ts'

function allowed({ alias, kind }: Target): boolean {
  const mappings = new Map<string, string>()
  let matched = false
  for (const entry of (process.env.CONTROL_CENTER_ALIASES ?? '').split(',')) {
    const match = /^(instabox|lightsail):([A-Za-z0-9][A-Za-z0-9_.-]{0,127})$/.exec(entry.trim())
    if (!match) return false
    const [, type, name] = match
    // OpenSSH host patterns are case-insensitive, even when local labels aren't.
    const key = name.toLowerCase()
    if (mappings.has(key) && mappings.get(key) !== type) return false
    mappings.set(key, type)
    if (alias === name && kind === type) matched = true
  }
  return matched
}

export async function collect(target: Target, script: string, signal: AbortSignal): Promise<string> {
  if (!allowed(target)) {
    throw new Error('Alias SSH tidak diizinkan')
  }
  const failure = new Error('Koneksi SSH gagal')
  if (signal.aborted) throw failure
  return new Promise<string>((resolve, reject) => {
    const ssh = spawn('ssh', [
      ...(process.env.CONTROL_CENTER_SSH_CONFIG ? ['-F', process.env.CONTROL_CENTER_SSH_CONFIG] : []),
      '-T', '-a', '-x', '-oBatchMode=yes', '-oStrictHostKeyChecking=yes',
      '-oClearAllForwardings=yes', '-oControlPath=none', '-oConnectTimeout=12',
      '--', target.alias, 'python3 -I -B -',
    ], { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], timeout: 12000, signal })
    let output = ''
    ssh.stdout.setEncoding('utf8')
    ssh.stdout.on('data', chunk => {
      if (output.length + chunk.length > 192 * 1024) {
        ssh.kill()
        reject(failure)
      } else output += chunk
    })
    ssh.on('error', () => reject(failure))
    ssh.stdin.on('error', () => reject(failure))
    ssh.on('close', code => code === 0 ? resolve(output) : reject(failure))
    ssh.stdin.end(script)
  }).catch(() => { throw failure })
}
