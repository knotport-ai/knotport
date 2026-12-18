import { expect, it } from 'vitest'
import { getOptionalSetupDecision } from './worktree-setup-decision-recovery'

it('defaults read-only creation to skip without changing ordinary creation', () => {
  const flags = new Map<string, string | boolean>()
  expect(getOptionalSetupDecision(flags)).toBeUndefined()
  flags.set('read-only', true)
  expect(getOptionalSetupDecision(flags)).toBe('skip')
  flags.set('setup', 'skip')
  expect(getOptionalSetupDecision(flags)).toBe('skip')
  flags.set('setup', 'run')
  expect(() => getOptionalSetupDecision(flags)).toThrow('--read-only')
  flags.delete('setup')
  flags.set('run-hooks', true)
  expect(() => getOptionalSetupDecision(flags)).toThrow('--read-only')
})
