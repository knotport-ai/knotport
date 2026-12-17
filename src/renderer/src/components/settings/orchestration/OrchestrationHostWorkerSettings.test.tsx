// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import { LOCAL_SETTINGS_HOST_SCOPE } from '../host-scope/settings-host-scope'
import { OrchestrationHostWorkerSettings } from './OrchestrationHostWorkerSettings'

vi.mock('@/store/slices/runtime-status/views/use-runtime-status-view', () => ({
  useRuntimeHostStatusSelector: () => true
}))
vi.mock('../host-scope/setting-scope-label', () => ({ usePickedSettingsHostName: () => null }))
afterEach(cleanup)

it('keeps adaptive concurrency opt-in and updates the selected host', () => {
  const settings = getDefaultSettings('/tmp/fixture-home')
  const updateSettings = vi.fn()
  const view = render(
    <OrchestrationHostWorkerSettings
      settings={settings}
      hostScope={LOCAL_SETTINGS_HOST_SCOPE}
      updateSettings={updateSettings}
    />
  )
  const adaptive = screen.getByRole('switch', { name: 'Adaptive concurrency governor' })
  expect(adaptive.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(adaptive)
  expect(updateSettings).toHaveBeenCalledWith({ adaptiveWorkerConcurrency: true })
  view.rerender(
    <OrchestrationHostWorkerSettings
      settings={{ ...settings, adaptiveWorkerConcurrency: true }}
      hostScope={LOCAL_SETTINGS_HOST_SCOPE}
      updateSettings={updateSettings}
    />
  )
  expect(adaptive.getAttribute('aria-checked')).toBe('true')
  fireEvent.click(adaptive)
  expect(updateSettings).toHaveBeenCalledWith({ adaptiveWorkerConcurrency: false })
})
