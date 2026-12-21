import { expect, it } from 'vitest'
import { countFocusSettingReads, discoverFocusReaders } from './check-focus-read-ratchet.mjs'

it('counts member reads of the setting', () => {
  expect(countFocusSettingReads('const id = settings.activeRuntimeEnvironmentId')).toBe(1)
  expect(countFocusSettingReads('const id = settings?.activeRuntimeEnvironmentId')).toBe(1)
  expect(countFocusSettingReads('const id = settings\n  ?.activeRuntimeEnvironmentId')).toBe(1)
})

it('does not read the setting from a comment that ends above its object key', () => {
  const defaults = [
    'export function buildDefaults() {',
    '  return {',
    '    // Local desktop stays the default until the user picks another host.',
    '    activeRuntimeEnvironmentId: null',
    '  }',
    '}'
  ].join('\n')
  expect(countFocusSettingReads(defaults)).toBe(0)
  const readers = discoverFocusReaders(new Map([['src/shared/defaults.ts', defaults]]))
  expect(readers.has('buildDefaults')).toBe(false)
})
