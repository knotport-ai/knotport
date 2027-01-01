// The People page in the sidebar while Knotport can't be reached, driven from a spec through
// window.__peopleOffline: the list's state, each Try again's read, the sidebar's width and the language.
import { useState } from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import {
  createFixturePeopleSource,
  fixtureContacts,
  readySnapshot
} from '../../component-fixtures/fixture-people'
import { setup, STORE } from '../../component-fixtures/fixture-people-sidebar'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { SidebarBotsSection } from '@/components/bots/SidebarBotsSection'
import { SidebarGroupsSection } from '@/components/bots/SidebarGroupsSection'
import { SidebarPages } from '@/components/sidebar/pages/SidebarPages'
import { SidebarContentViewport } from '@/components/sidebar/SidebarContentViewport'
import { i18n, loadRendererUiLanguage } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import type { UiLanguage } from '../../../../shared/i18n/ui-language'
import { PeopleSourceContext, type PeopleSource } from './people-source'
import type { PeopleSnapshot } from './people-view-model'
import { SidebarPeopleSection } from './SidebarPeopleSection'

const STEPS = {
  loading: { kind: 'loading', connection: 'connecting' },
  unreachable: { kind: 'loading', connection: 'disconnected' },
  /** The first read answers while the service is still unreachable. */
  people: readySnapshot(fixtureContacts(5), { connection: 'disconnected' }),
  reconnected: readySnapshot(fixtureContacts(5), { connection: 'connected' })
} satisfies Record<string, PeopleSnapshot>

type Step = keyof typeof STEPS

type PeopleOfflineControl = {
  show: (step: Step) => void
  /** How many reads Try again has asked for; each waits for `answer` or `refuse`. */
  reads: () => number
  answer: () => void
  refuse: () => void
  setWidth: (width: number) => void
  setLanguage: (language: UiLanguage) => Promise<void>
}

declare global {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- Window requires declaration merging.
  interface Window {
    __peopleOffline?: PeopleOfflineControl
  }
}

/** Starts with the loading rows, as the app does before the first read. */
function controlledSource(setWidth: (width: number) => void): PeopleSource {
  let snapshot: PeopleSnapshot = STEPS.loading
  const listeners = new Set<() => void>()
  const waiting: { resolve: () => void; reject: (error: Error) => void }[] = []
  let asked = 0
  window.__peopleOffline = {
    show: (step) => {
      snapshot = STEPS[step]
      listeners.forEach((listener) => listener())
    },
    reads: () => asked,
    answer: () => waiting.shift()?.resolve(),
    refuse: () => waiting.shift()?.reject(new Error('The sync service did not answer.')),
    setWidth,
    setLanguage: async (language) => {
      useAppStore.setState(({ settings }) => ({
        settings: settings && { ...settings, uiLanguage: language }
      }))
      await i18n.changeLanguage(await loadRendererUiLanguage(language))
    }
  }
  return {
    ...createFixturePeopleSource(STEPS.loading),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => snapshot,
    refresh: () => {
      asked += 1
      return new Promise<void>((resolve, reject) => waiting.push({ resolve, reject }))
    }
  }
}

function PeopleOfflineFrame(): React.JSX.Element {
  // The store's default sidebar width; the sidebar resizes from 220 to 500.
  const [width, setWidth] = useState(280)
  const [source] = useState(() => controlledSource(setWidth))
  return (
    <ConfirmationDialogProvider>
      <div
        data-people-offline-frame=""
        className="flex flex-col bg-worktree-sidebar text-worktree-sidebar-foreground"
        style={{ height: 520, width }}
      >
        <SidebarContentViewport>
          <SidebarPages
            notices={null}
            bots={<SidebarBotsSection onOpenBot={() => {}} />}
            people={
              <PeopleSourceContext.Provider value={source}>
                <SidebarPeopleSection />
              </PeopleSourceContext.Provider>
            }
            groups={<SidebarGroupsSection onOpenGroup={() => {}} />}
          />
        </SidebarContentViewport>
      </div>
    </ConfirmationDialogProvider>
  )
}

export const sidebar = defineFixture({
  width: 560,
  store: { ...STORE, sidebarPage: 'people' },
  setup,
  render: () => <PeopleOfflineFrame />
})
