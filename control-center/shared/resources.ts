import type { Memory } from './telemetry.ts'

export type Limits = Record<'CPU'|'RAM'|'Disk'|'Swap', [number, number]>
export const defaults: Limits = { CPU:[70,90], RAM:[70,85], Disk:[75,90], Swap:[30,70] }
export function severity(value: number | null | undefined, [warning, critical]: [number,number]) {
  return value == null ? 'Belum terukur' : value >= critical ? 'Kritis' : value >= warning ? 'Waspada' : 'Normal'
}
export function swapPercent(memory?: Memory) {
  return memory?.swapTotal ? memory.swapUsed * 100 / memory.swapTotal : null
}
export function duration(seconds: number) {
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor(seconds / 3600) % 24
  const minutes = Math.floor(seconds / 60) % 60
  return [days && `${days} hari`, hours && `${hours} jam`, minutes && `${minutes} menit`,
    !days && `${Math.floor(seconds % 60)} detik`].filter(Boolean).join(' ')
}
