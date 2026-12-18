import { expect, it } from 'vitest'
import { BUNDLED_HARNESS_PROFILE_SNAPSHOT } from '../../../../../shared/harness/harness-profile-catalog'
import { scanProfile } from './profile'

it('resolves the scan profile from the harness catalog and falls back to guided', () => {
  expect(scanProfile('claude', 'haiku')).toBe('guided')
  const catalog = {
    ...BUNDLED_HARNESS_PROFILE_SNAPSHOT,
    document: {
      ...BUNDLED_HARNESS_PROFILE_SNAPSHOT.document,
      overrides: [{ model: 'frontier-x', profile: 'frontier-native' as const }]
    }
  }
  expect(scanProfile('claude', 'frontier-x', catalog)).toBe('frontier-native')
  expect(scanProfile('claude', 'haiku', catalog)).toBe('guided')
})
