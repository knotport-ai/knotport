import { expect, it, vi } from 'vitest'
import { getDefaultPersistedState } from '../../../../shared/knotport-profiles/constants'
import { sanitizeRendererSettingsUpdate } from '../../../ipc/settings/renderer-settings-update'
import { updateSettings } from '../../applying-settings/settings-update'
import { normalizeLoadedGlobalSettings } from './normalize-loaded-global-settings'
import { prepareLoadedProfileSettings } from './prepare-loaded-profile-settings'
import { prepareLoadedTerminalSettings } from './prepare-loaded-terminal-settings'
import { hostSlotBounds } from '../../../runtime/orchestration/scheduler/concurrency-governor'

it.each([0, 1, 256, 257, -1, 2.5, Number.NaN])(
  'validates host maximum %s on write and load',
  (value) => {
    const state = getDefaultPersistedState('/fixture-home')
    state.settings.maxConcurrentWorkers = 6
    const update = { maxConcurrentWorkers: value }
    const valid = [0, 1, 256].includes(value)
    expect(sanitizeRendererSettingsUpdate(update).maxConcurrentWorkers).toBe(
      valid ? value : undefined
    )
    updateSettings(
      {
        state,
        scheduleSave: vi.fn(),
        notifySettingsChanged: vi.fn(),
        removeRetainedBlob: vi.fn(),
        bumpLocalWorktreeScanGeneration: vi.fn()
      },
      update
    )
    expect(state.settings.maxConcurrentWorkers).toBe(valid ? value : 6)
    Object.assign(state.settings, update, {
      adaptiveWorkerConcurrency: 'true'
    })
    const terminal = prepareLoadedTerminalSettings(state, () => {})
    const profile = prepareLoadedProfileSettings(state, terminal.defaults, () => {})
    const loaded = normalizeLoadedGlobalSettings(state, terminal, profile)
    expect(loaded).toMatchObject({
      maxConcurrentWorkers: valid ? value : 0,
      adaptiveWorkerConcurrency: false
    })
    expect(hostSlotBounds(12, 36864, loaded.maxConcurrentWorkers).maxSlots).toBe(
      valid && value ? value : 9
    )
  }
)

it('does not replace the adaptive switch with a malformed value', () => {
  const state = getDefaultPersistedState('/fixture-home')
  state.settings.adaptiveWorkerConcurrency = true
  const invalid = { maxConcurrentWorkers: 2, adaptiveWorkerConcurrency: 'off' }
  // Simulate invalid data crossing an untyped settings transport.
  const fields: Partial<typeof state.settings> = { ...JSON.parse(JSON.stringify(invalid)) }
  expect(sanitizeRendererSettingsUpdate(fields)).toEqual({ maxConcurrentWorkers: 2 })
  updateSettings(
    {
      state,
      scheduleSave: vi.fn(),
      notifySettingsChanged: vi.fn(),
      removeRetainedBlob: vi.fn(),
      bumpLocalWorktreeScanGeneration: vi.fn()
    },
    fields
  )
  expect(state.settings).toMatchObject({
    adaptiveWorkerConcurrency: true,
    maxConcurrentWorkers: 2
  })
})
