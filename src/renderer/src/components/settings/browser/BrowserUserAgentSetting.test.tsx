// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type {
  BrowserIdentityModeStatus,
  BrowserUserAgentMode
} from '../../../../../shared/browser/identity/browser-user-agent-mode'
import { BrowserUserAgentSetting } from './BrowserUserAgentSetting'

vi.mock('@/app-shell/platform/web-client-location', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isLocalDesktopHost: () => true
}))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function identity(mode: BrowserUserAgentMode): BrowserIdentityModeStatus['identity'] {
  return {
    state: 'valid',
    appliedMode: mode,
    configuredMode: mode,
    explicitSelection: true,
    migrationNoticePending: false,
    restartRequired: false
  }
}

it('keeps the identity just chosen when a read from before it answers late', async () => {
  const native: BrowserIdentityModeStatus = { identity: identity('native'), migrationNotice: null }
  const identityGet = vi.fn(async () => native)
  const identitySet = async (mode: BrowserUserAgentMode) => ({ ok: true, identity: identity(mode) })
  vi.stubGlobal('api', { browser: { identityGet, identitySet } })
  const setting = (
    <TooltipProvider>
      <BrowserUserAgentSetting />
    </TooltipProvider>
  )
  const first = render(setting)
  await act(async () => {})
  first.unmount()

  const late = Promise.withResolvers<BrowserIdentityModeStatus>()
  identityGet.mockReturnValueOnce(late.promise)
  render(setting)
  const chosen = (): string | null =>
    screen.getByRole('radio', { name: 'Cleaned' }).getAttribute('aria-checked')
  await act(async () => {
    fireEvent.click(screen.getByRole('radio', { name: 'Cleaned' }))
  })
  expect(chosen()).toBe('true')
  await act(async () => late.resolve(native))
  expect(chosen()).toBe('true')
})
