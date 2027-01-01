import type { LogEvent } from '../shared/telemetry.ts'

// Only generated descriptions and numeric durations may cross the telemetry boundary.
export function parseEvent(id: string, line: string, at = Date.now()): LogEvent {
  const stamp = /^\[(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)\]\s*/.exec(line)
  if (stamp) {
    const time = Date.parse(`${stamp[1]}T${stamp[2]}Z`)
    if (Number.isFinite(time)) at = time
    line = line.slice(stamp[0].length)
  }
  const event = (type: LogEvent['type'], message: string, level: LogEvent['level'] = 'info'): LogEvent =>
    ({ id, at, type, message, level })
  if (/^- \S+ .+ -> review \([^)]*\)$/.test(line)) return event('review', 'Tugas masuk review')
  if (/^(?:account (?:is )?restricted|status: restricted)[.!]?$/i.test(line.trim()))
    return event('warning', 'Restricted · akun dibatasi', 'warn')
  if (/^(?:challenge required|captcha required|status: challenge)[.!]?$/i.test(line.trim()))
    return event('warning', 'Challenge · verifikasi diperlukan', 'warn')
  if (/login|challenge|captcha|verifikasi|verification|platform-warning|needs-screenshot/i.test(line)) {
    return event('warning', 'Periksa login atau verifikasi', 'warn')
  }
  if (/^(?:mode: run\b|Scheduled restart job)/i.test(line)) return event('restart', 'Runner dimulai ulang', 'warn')
  if (/^(?:fatal:|call \d+ error:|berhenti:|Failed |Main process exited)/i.test(line)) {
    return event('error', 'Runner berhenti atau mengalami kesalahan', 'error')
  }
  if (/ -> (?:error|action-failed) /.test(line)) {
    return event('error', 'Aksi tugas gagal dijalankan', 'error')
  }
  if (line.startsWith('log: ')) {
    for (const note of line.slice(5).split(' | ').reverse()) {
      const wait = /^(?:(?:scan 429|start 429|cooldown from panel), wait (\d{1,5})s|no tasks available, wait (\d{1,5})s(?: \(limit timer\))? then refresh \(\d+\)|burst rest (\d{1,5})s after \d+ tasks)$/.exec(note)
      if (!wait) continue
      const waitSeconds = Number(wait[1] ?? wait[2] ?? wait[3])
      if (waitSeconds > 0 && waitSeconds <= 86400) {
        return { ...event('wait', `Menunggu ${waitSeconds} detik`), waitSeconds }
      }
      break
    }
  }
  if (/^(call \d+: completed=\d+|- \S+ .+ -> approved )/.test(line)) return event('activity', 'Aktivitas runner')
  return event('other', 'Catatan lain')
}
