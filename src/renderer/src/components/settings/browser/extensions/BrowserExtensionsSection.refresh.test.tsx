// @vitest-environment happy-dom
// A refused refresh keeps the extensions, or the line saying there are none, and says so once.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import type { BrowserExtensionListResult } from '../../../../../../shared/browser/extensions/browser-extension-types'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { BrowserExtensionsSection } from './BrowserExtensionsSection'

const NOTICE = 'Couldn’t refresh extensions. Showing the last read.'
const READER: BrowserExtensionListResult['extensions'][number] = {
  id: 'reader',
  name: 'Reader',
  version: '1.2.0',
  source: 'webstore',
  path: '/home/fixture/extensions/reader',
  enabled: true,
  iconDataUrl: null,
  hasOptionsPage: false,
  permissions: [],
  loadError: null,
  heldUpdateVersion: null
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function mount(profileId: string, first: BrowserExtensionListResult) {
  const replies: {
    resolve: (value: BrowserExtensionListResult) => void
    reject: (e: Error) => void
  }[] = []
  let changed = (): void => {}
  vi.stubGlobal('api', {
    ...window.api,
    browser: {
      ...window.api?.browser,
      extensionsList: () =>
        new Promise<BrowserExtensionListResult>((resolve, reject) =>
          replies.push({ resolve, reject })
        ),
      onExtensionsChanged: (callback: () => void) => {
        changed = callback
        return () => {}
      }
    }
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the section reads only this setting.
  const settings = { browserExtensionsEnabled: true } as GlobalSettings
  render(
    <ConfirmationDialogProvider>
      <TooltipProvider>
        <BrowserExtensionsSection
          profileId={profileId}
          profileLabel="Default"
          settings={settings}
          updateSettings={async () => {}}
        />
      </TooltipProvider>
    </ConfirmationDialogProvider>
  )
  return {
    async answer(): Promise<void> {
      await act(async () => replies[0].resolve(first))
    },
    async refuseRefresh(): Promise<void> {
      act(() => changed())
      await waitFor(() => expect(replies).toHaveLength(2))
      await act(async () => replies[1].reject(new Error('profile unavailable')))
    },
    async answerRefresh(next: BrowserExtensionListResult): Promise<void> {
      act(() => changed())
      await waitFor(() => expect(replies).toHaveLength(3))
      await act(async () => replies[2].resolve(next))
    }
  }
}

it.each([
  { variant: 'rows', first: { active: true, extensions: [READER] }, kept: 'Reader' },
  {
    variant: 'empty',
    first: { active: true, extensions: [] },
    kept: 'No extensions installed. Add one from the Chrome Web Store above.'
  }
])(
  'keeps the $variant answer on a refused refresh and says so once',
  async ({ variant, first, kept }) => {
    const page = mount(`profile-${variant}`, first)
    await page.answer()
    expect(screen.getByText(kept)).toBeTruthy()
    expect(screen.queryByText(NOTICE)).toBeNull()

    await page.refuseRefresh()
    expect(screen.getByText(kept)).toBeTruthy()
    expect(screen.getAllByText(NOTICE)).toHaveLength(1)

    await page.answerRefresh(first)
    await waitFor(() => expect(screen.queryByText(NOTICE)).toBeNull())
  }
)
