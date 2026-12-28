// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { I18nProvider } from '@/i18n/I18nProvider'
import { withFallback } from '@/web/preload-api/web-fallback-api'
import type { BrowserPasswordsStatus } from '../../../../../../shared/browser/passwords/browser-passwords-types'
import { BrowserPasswordsSection } from './BrowserPasswordsSection'

vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => async () => true
}))
vi.mock('@/store/retained-views/app-state-view', () => ({
  useAppStateValue: (select: (state: { settingsSearchQuery: string }) => unknown) =>
    select({ settingsSearchQuery: '' })
}))
vi.mock('./BrowserPasswordPreferences', () => ({ BrowserPasswordPreferences: () => null }))
vi.mock('./BrowserPasswordEntryDialog', () => ({ BrowserPasswordEntryDialog: () => null }))
vi.mock('./BrowserPasswordImportMenu', () => ({ BrowserPasswordImportMenu: () => null }))
vi.mock('./BrowserPasswordNeverList', () => ({ BrowserPasswordNeverList: () => null }))

const STATUS: BrowserPasswordsStatus = {
  availability: { available: true },
  reauthMethod: 'none'
}
// A read that keeps going stops being answered here, so the test fails on its count, not a timeout.
const MOST_READS = 20

let list: ReturnType<typeof vi.fn>
let logged: ReturnType<typeof vi.spyOn>

/** The browser build's `window.api`: every read of `window.api.browserPasswords` is a new object. */
function installWebApi(answer: () => Promise<unknown[]>): void {
  list = vi.fn(() =>
    list.mock.calls.length > MOST_READS ? new Promise(() => undefined) : answer()
  )
  Object.assign(window, {
    api: withFallback(
      {
        browserPasswords: {
          getStatus: vi.fn(async () => STATUS),
          list,
          listNever: vi.fn(async () => [])
        }
      },
      []
    )
  })
}

beforeEach(() => {
  logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  cleanup()
  logged.mockRestore()
})

async function show(): Promise<void> {
  render(
    <I18nProvider>
      <TooltipProvider>
        <BrowserPasswordsSection
          browserProfileId="default"
          profileLabel="Default"
          settings={{
            browserPasswordsOfferToSave: true,
            browserPasswordsFillRequiresReauth: false
          }}
          updateSettings={() => undefined}
        />
      </TooltipProvider>
    </I18nProvider>
  )
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
}

it('reads a refused vault once and says so, and Try again reads it once more', async () => {
  installWebApi(async () => {
    throw new Error('the vault is locked')
  })
  await show()
  expect(list).toHaveBeenCalledTimes(1)
  expect(screen.getByText('Couldn’t load saved passwords')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
  expect(list).toHaveBeenCalledTimes(2)
  expect(screen.getByText('Couldn’t load saved passwords')).toBeTruthy()
})

it('reads an empty vault once and shows that nothing is saved', async () => {
  installWebApi(async () => [])
  await show()
  expect(list).toHaveBeenCalledTimes(1)
  expect(screen.getByText('No saved passwords yet')).toBeTruthy()
})
