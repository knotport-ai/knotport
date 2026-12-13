import type React from 'react'
import { defineFixture, type ComponentFixture } from '../../../component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import { ShortcutsPane } from './ShortcutsPane'

function ShortcutsPaneFixtureView(): React.JSX.Element {
  return (
    <div className="settings-view-shell bg-background text-foreground">
      <div className="mx-auto flex h-[640px] w-full max-w-[784px] flex-col px-8 py-6">
        <ShortcutsPane />
      </div>
    </div>
  )
}

function shortcutsPaneFixture(
  width: number,
  terminalShortcutPolicy: 'knotport-first' | 'terminal-first' = 'knotport-first'
): ComponentFixture {
  return defineFixture({
    width,
    store: {
      settings: {
        ...getDefaultSettings('/tmp'),
        terminalShortcutPolicy
      }
    },
    render: () => <ShortcutsPaneFixtureView />
  })
}

export const desktop784 = shortcutsPaneFixture(784)
export const desktopTerminalFirst784 = shortcutsPaneFixture(784, 'terminal-first')
export const narrow520 = shortcutsPaneFixture(520)
