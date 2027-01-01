import { describe, expect, it } from 'vitest'
import { parseEvent } from '../server/parse.ts'

describe('parseEvent', () => {
  it('distinguishes a stopped runner from a failed task action', () => {
    expect(parseEvent('a', 'fatal: browser closed').message).toBe('Runner berhenti atau mengalami kesalahan')
    expect(parseEvent('b', '[2027-01-01 00:57:07]   - follow @user -> action-failed (error, none)').message).toBe(
      'Aksi tugas gagal dijalankan',
    )
    expect(parseEvent('c', '  - follow @user -> error (followed)').message).toBe('Aksi tugas gagal dijalankan')
  })
})
