import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  closeTestStores,
  createStore,
  readPersistedState,
  testState,
  writeDataFile
} from './persistence-test-harness'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: { isEncryptionAvailable: () => false }
}))

beforeEach(() => {
  testState.dir = mkdtempSync(join(tmpdir(), 'knotport-card-exit-motion-'))
})

afterEach(async () => {
  await closeTestStores()
  rmSync(testState.dir, { recursive: true, force: true })
})

const profile = (settings: Record<string, unknown>) => ({
  schemaVersion: 1,
  repos: [],
  worktreeMeta: {},
  settings,
  ui: {},
  githubCache: { pr: {}, issue: {} },
  workspaceSession: {}
})

it('starts a profile saved before the setting existed on Expressive with Burn', () => {
  writeDataFile(profile({}))
  const settings = createStore().getSettings()
  expect(settings.cardExitMotion).toBe('expressive')
  expect(settings.cardExitCancelEffect).toBe('burn')
})

it('keeps the chosen motion and cancel effect across a restart', async () => {
  writeDataFile(profile({}))
  const store = createStore()
  store.updateSettings({ cardExitMotion: 'subtle', cardExitCancelEffect: 'blocks' })
  await store.flushAsync()
  await closeTestStores()

  expect(readPersistedState().settings).toMatchObject({
    cardExitMotion: 'subtle',
    cardExitCancelEffect: 'blocks'
  })
  const reopened = createStore().getSettings()
  expect(reopened.cardExitMotion).toBe('subtle')
  expect(reopened.cardExitCancelEffect).toBe('blocks')
})

// A renderer write arrives untyped over IPC, so the store sees values outside the union too.
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: deliberately invalid values that only this test sends; the store must normalize them, not trust the type.
const OUTSIDE_THE_UNION = {
  cardExitMotion: 'loud',
  cardExitCancelEffect: 'confetti'
} as unknown as Partial<GlobalSettings>

it('stores the default instead of an unknown value from a write', async () => {
  writeDataFile(profile({ cardExitMotion: 'off', cardExitCancelEffect: 'plume' }))
  const store = createStore()
  store.updateSettings(OUTSIDE_THE_UNION)
  expect(store.getSettings().cardExitMotion).toBe('expressive')
  expect(store.getSettings().cardExitCancelEffect).toBe('burn')
  await store.flushAsync()
  await closeTestStores()
  expect(createStore().getSettings().cardExitMotion).toBe('expressive')
})

it('loads an unknown saved value as the default and leaves other writes alone', async () => {
  writeDataFile(profile({ cardExitMotion: 'loud', cardExitCancelEffect: 'plume' }))
  const store = createStore()
  expect(store.getSettings().cardExitMotion).toBe('expressive')
  expect(store.getSettings().cardExitCancelEffect).toBe('plume')
  store.updateSettings({ holidayDecorations: 'off' })
  expect(store.getSettings().cardExitCancelEffect).toBe('plume')
})
