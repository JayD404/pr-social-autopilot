export function usd(value: string): bigint {
  if (!/^-?\d{1,13}(?:\.\d{1,6})?$/.test(value)) throw new Error('Nominal USD tidak valid.')
  const [whole, fraction = ''] = value.split('.')
  const micro = BigInt(whole + fraction.padEnd(6, '0'))
  if (BigInt.asIntN(64, micro) !== micro) throw new Error('Nominal di luar batas SQLite.')
  return micro
}

export function decimal(micro: bigint): string {
  const digits = (micro < 0n ? -micro : micro).toString().padStart(7, '0')
  const fraction = digits.slice(-6).replace(/0+$/, '')
  return (micro < 0n ? '-' : '') + digits.slice(0, -6) + (fraction ? '.' + fraction : '')
}
