// The page the late-loading settings fixtures share: a button that opens and closes a section the way
// switching tabs does, with a line below it that must not move.
import { useState } from 'react'
import { defineFixture, type ComponentFixture } from '../../component-fixtures/component-fixture'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import { ConfirmationDialogProvider } from '../dismiss/confirmation/confirmation-dialog'

export const FIXTURE_TIME = Date.UTC(2026, 11, 20, 9, 30)

/** Merges methods into one part of `window.api`, which the browser bridge otherwise answers. */
export function stubApi(part: keyof typeof window.api, methods: Record<string, unknown>): void {
  Reflect.set(window.api, part, { ...window.api[part], ...methods })
}

function Page({ children }: { children: () => React.ReactNode }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <ConfirmationDialogProvider>
      <div className="settings-view-shell flex flex-col gap-4 p-4">
        <button
          type="button"
          data-open-page={open}
          className="w-fit text-xs"
          onClick={() => setOpen((current) => !current)}
        >
          {open ? 'Close' : 'Open'}
        </button>
        <div data-page="">{open ? children() : null}</div>
        <p data-below="" className="text-xs">
          The line below
        </p>
      </div>
    </ConfirmationDialogProvider>
  )
}

export function page(
  render: () => React.ReactNode,
  setup: () => void,
  store?: Partial<AppState>
): ComponentFixture {
  return defineFixture({
    width: 760,
    setup,
    ...(store ? { store } : {}),
    render: () => <Page>{render}</Page>
  })
}

export function WithSettings({
  children
}: {
  children: (
    settings: GlobalSettings,
    update: (updates: Partial<GlobalSettings>) => void
  ) => React.ReactNode
}): React.ReactNode {
  const settings = useAppStore((s) => s.settings)
  return settings
    ? children(settings, (updates) =>
        useAppStore.setState({ settings: { ...settings, ...updates } })
      )
    : null
}
