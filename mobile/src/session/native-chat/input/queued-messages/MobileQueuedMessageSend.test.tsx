// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import {
  MobileNativeChatQueuedMessages,
  mobileNativeChatChordHeadId
} from './MobileNativeChatQueuedMessages'
import type { MobileQueuedMessageCard } from './mobile-structured-queued-message-cards'

type SheetAction = { id?: string; label: string; hint?: string; disabled?: boolean }
const sheet = vi.hoisted((): { actions: SheetAction[] } => ({ actions: [] }))

vi.mock('react-native', () => vi.importActual('react-native-web'))
vi.mock('react-native-svg', () => ({
  default: 'svg',
  Svg: 'svg',
  Path: 'path',
  Circle: 'circle',
  Rect: 'rect',
  Line: 'line'
}))
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null }
}))
vi.mock('../../../../platform/haptics/haptics', () => ({
  triggerMediumImpact: () => {},
  triggerSelection: () => {}
}))
vi.mock('../../../../components/reorder/DragReorderList', () => ({ DragReorderList: () => null }))
vi.mock('../../../../components/sheets/ActionSheetModal', () => ({
  ActionSheetModal: ({ actions }: { actions: SheetAction[] }) => {
    sheet.actions = actions
    return null
  }
}))
vi.mock('./MobileQueuedMessageComposer', () => ({ MobileQueuedMessageComposer: () => null }))
vi.mock('./MobileQueuedCardText', () => ({ MobileQueuedCardText: () => null }))
vi.mock('../../transcript/agent-messages/MobileAgentMessageSenders', () => ({
  MobileAgentMessageSenders: () => null
}))
vi.mock('../../transcript/messages/MobileNativeChatUserMessageMarks', () => ({
  MobileQueuedTypedByLine: () => null,
  usePhoneOtherPersonTypist: () => undefined
}))
vi.mock('../../../../components/icons/MobileAgentIcon', () => ({ MobileAgentIcon: () => null }))
vi.mock('./MobileQueuedMessageScrollList', () => ({
  MobileQueuedMessageScrollList: ({
    children
  }: {
    children: (reveal: () => void, drag: object, show: () => void) => React.ReactNode
  }) =>
    children(
      () => {},
      {},
      () => {}
    )
}))

const card = (extra: Partial<MobileQueuedMessageCard>): MobileQueuedMessageCard => ({
  messageId: 'one',
  position: 0,
  text: 'Use revised prices',
  line: 'Use revised prices',
  state: 'waiting',
  hold: 'turn',
  needsAttention: false,
  caption: null,
  ...extra
})

it.each([
  { shown: 'a card the turn takes', extra: {}, label: 'Send now', off: false },
  {
    shown: 'a card waiting for the agent to start',
    extra: { waitsForAgent: true, waitReason: 'starting', sendWhenReady: true },
    label: 'Send when ready',
    hint: 'Sends as soon as the agent can take it',
    off: false
  },
  {
    shown: 'a card behind an open request',
    extra: { waitsForAgent: true, waitReason: 'prompt' },
    label: 'Send now',
    hint: 'Answer the pending request first',
    off: true
  },
  {
    shown: 'a card held on this phone',
    extra: { waitsForAgent: true, caption: 'Sends when the desktop is back' },
    label: 'Send now',
    hint: 'Sends when the desktop is back',
    off: true
  },
  {
    shown: 'a card while the turn stops',
    extra: {},
    steerHeld: true,
    label: 'Send now',
    hint: 'Wait for the agent to stop',
    off: true
  }
] as const)('offers the same Send in the row and its menu for $shown', async (scene) => {
  const { extra, label, off } = scene
  const hint = 'hint' in scene ? scene.hint : undefined
  const steerHeld = 'steerHeld' in scene
  const cards = [card(extra)]
  const onSend = vi.fn(async () => true)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const button = (name: string) =>
    container.querySelector<HTMLElement>(`[role="button"][aria-label="${name}"]`)!
  try {
    await act(async () =>
      root.render(
        <MobileNativeChatQueuedMessages
          cards={cards}
          agentWorking
          steerHeld={steerHeld}
          onSend={onSend}
        />
      )
    )
    await act(async () => button('More actions').click())
    const menu = sheet.actions.find((action) => action.id === 'sendNow')
    expect(menu).toMatchObject({ label, disabled: off })
    expect(menu?.hint).toBe(hint)
    expect(button(label).getAttribute('aria-disabled') === 'true').toBe(off)
    await act(async () => button(label).click())
    expect(onSend).toHaveBeenCalledTimes(off ? 0 : 1)
    // The keyboard chord presses only what goes in now.
    expect(mobileNativeChatChordHeadId({ cards, steerHeld, agentWorking: true }, true)).toBe(
      off || 'waitsForAgent' in extra ? null : 'one'
    )
  } finally {
    act(() => root.unmount())
    container.remove()
  }
})
