import { expect, it, vi } from 'vitest'
import type { PersistedUIState } from '../../../../shared/knotport-profiles/persisted-ui-state-types'
import { publishWorkspaceViewChanges } from './runtime-workspace-view-change-events'

it('tells phones about a changed chat pin once, and nothing when the pins stay the same', () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the pins are read or changed
  const ui = { pinnedBotChatIds: ['side'] } as unknown as PersistedUIState
  let save: (next: PersistedUIState) => void = () => {}
  const emit = vi.fn()
  publishWorkspaceViewChanges(
    {
      getUI: () => ui,
      onUIChanged: (listener) => {
        save = listener
        return () => {}
      }
    },
    emit
  )

  save({ ...ui, pinnedBotChatIds: ['side'] })
  expect(emit).not.toHaveBeenCalled()

  save({ ...ui, pinnedBotChatIds: [] })
  save({ ...ui, pinnedBotChatIds: [] })
  expect(emit).toHaveBeenCalledExactlyOnceWith({ type: 'workspaceViewChanged' })
})
