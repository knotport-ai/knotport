import { expect, it } from 'vitest'
import { ordinaryOwnerToolMode } from './ordinary-owner-execution'
import { claudeLaunchMatchesOwnerPermission } from '../claude/structured/launch/claude-structured-spawn-options'
import { claudeStructuredPermissionOptions } from '../claude/structured/launch/claude-structured-permission-options'

it.each([
  ['claude', 'ask'],
  ['claude', 'accept-edits'],
  ['claude', 'auto'],
  ['codex', 'ask'],
  ['codex', 'auto'],
  ['gemini', 'ask'],
  ['antigravity', 'ask'],
  ['omp', 'ask'],
  ['codex', 'full-access']
])('uses the same saved and current decision for %s %s', (provider, mode) => {
  expect(ordinaryOwnerToolMode(provider, mode, mode)).toBe(true)
  expect(ordinaryOwnerToolMode(provider, 'ask', 'full-access')).toBe(false)
  expect(ordinaryOwnerToolMode(provider, mode, undefined)).toBe(false)
})
it('keeps unknown or unrepresentable provider modes on the protected path', () => {
  expect(ordinaryOwnerToolMode('unknown-fixture', 'full-access', 'full-access')).toBe(false)
  expect(ordinaryOwnerToolMode('gemini', 'auto', 'auto')).toBe(false)
  expect(ordinaryOwnerToolMode('pi', 'ask', null)).toBe(false)
  expect(ordinaryOwnerToolMode('pi', undefined, null)).toBe(true)
})

it.each(['ask', 'accept-edits', 'auto', 'full-access'] as const)(
  'accepts only the native Claude launch encoding of %s',
  (mode) => {
    const options = claudeStructuredPermissionOptions(mode)
    expect(claudeLaunchMatchesOwnerPermission(options, mode)).toBe(true)
    expect(claudeLaunchMatchesOwnerPermission(options, undefined)).toBe(false)
    expect(
      claudeLaunchMatchesOwnerPermission(options, mode === 'ask' ? 'full-access' : 'ask')
    ).toBe(false)
  }
)
