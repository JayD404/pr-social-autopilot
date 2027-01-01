import { expect, it } from 'vitest'
import { assess, dollars, units, transition } from '../shared/balances.ts'

const sample = { amount: '1.00000001', at: 100, status: 'Aktif' as const, failed: false }
it('compares and adds USD without rounding at the threshold', () => {
  expect(dollars(units('0.1') + units('0.20000001'))).toBe('$0.30000001')
  expect(assess(sample, '1.00000002', 30, 100).ready).toBe(false)
  expect(assess(sample, sample.amount, 30, 100).ready).toBe(true)
  expect(assess(sample, '', 30, 100).ready).toBe(false)
})
it('excludes stale, failed and absent readings without treating them as zero', () => {
  expect(assess(undefined, '1', 30, 100).value).toBeNull()
  expect(assess({...sample, failed:true}, '1', 30, 100).value).toBeNull()
  expect(assess(sample, '1', 30, 3600101).value).toBeNull()
  expect(assess({...sample,amount:'0'}, '1', 30, 100).value).toBe(0n)
  expect(assess({...sample,status:'Restricted'}, '1', 30, 100).ready).toBe(false)
})
it('requires a confirmed lower balance to rearm, independent of read status', () => {
  const first = transition(false, assess(sample, '1', 30, 100))
  expect(first.notify).toBe(true)
  const gap = transition(first.above, assess(undefined, '1', 30, 100))
  expect(transition(gap.above, assess(sample, '1', 30, 100)).notify).toBe(false)
  const low = transition(gap.above, assess({...sample, amount:'0.99'}, '1', 30, 100))
  expect(transition(low.above, assess(sample, '1', 30, 100)).notify).toBe(true)
})
