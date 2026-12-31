// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { NativeChatSendFollowUp } from '../../../../../../src/shared/native-chat/input/composer/native-chat-follow-up-behavior'
import type { MobileQueuedMessageCard } from '../../input/queued-messages/mobile-structured-queued-message-cards'
import { mobileNativeChatComposerKeyboard } from '../delivery/mobile-native-chat-composer-keyboard'
import { useMobileNativeChatComposerTray } from '../menus/use-mobile-native-chat-composer-tray'
import { MobileNativeChatComposerField } from './MobileNativeChatComposerField.web'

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
// The tray's lists are not drawn here; only which queued message a chord may send is.
vi.mock('../../input/tasks/MobileNativeChatBackgroundTasks', () => ({
  MobileNativeChatBackgroundTasks: () => null
}))
vi.mock('../../input/tasks/MobileNativeChatDockedTaskList', () => ({
  MobileNativeChatDockedTaskList: () => null
}))
vi.mock('../../input/tasks/MobileNativeChatWorkerDock', () => ({
  MobileNativeChatWorkerDock: () => null
}))
vi.mock('../../input/queued-messages/MobileQueuedMessageScrollList', () => ({
  MobileQueuedMessageScrollList: () => null
}))
vi.mock('../../input/queued-messages/MobileQueuedMessageComposer', () => ({
  MobileQueuedMessageComposer: () => null
}))
vi.mock('../../input/queued-messages/MobileQueuedCardText', () => ({
  MobileQueuedCardText: () => null
}))
vi.mock('../../transcript/agent-messages/MobileAgentMessageSenders', () => ({
  MobileAgentMessageSenders: () => null
}))
vi.mock('../../transcript/messages/MobileNativeChatUserMessageMarks', () => ({
  MobileQueuedTypedByLine: () => null,
  usePhoneOtherPersonTypist: () => undefined
}))
vi.mock('../../../../components/reorder/DragReorderList', () => ({ DragReorderList: () => null }))
vi.mock('../../../../components/sheets/ActionSheetModal', () => ({ ActionSheetModal: () => null }))
vi.mock('../../../../components/icons/MobileAgentIcon', () => ({ MobileAgentIcon: () => null }))
vi.mock('../../../../theme/themed-styles', () => ({
  themedStyleSheet: () => ({}),
  useThemedStyles: () => ({})
}))
vi.mock('../../../../theme/use-mobile-color-scheme', () => ({ useMobileColors: () => ({}) }))

const card = (
  messageId: string,
  extra: Partial<MobileQueuedMessageCard> = {}
): MobileQueuedMessageCard => ({
  messageId,
  position: 0,
  text: messageId,
  line: messageId,
  state: 'waiting',
  hold: 'turn',
  needsAttention: false,
  caption: null,
  ...extra
})

type Case = {
  cards?: MobileQueuedMessageCard[]
  draft?: string
  steerHeld?: boolean
  editing?: boolean
  goalHolds?: boolean
  followUp?: NativeChatSendFollowUp | null
}

let unmount: (() => void) | undefined
afterEach(() => {
  unmount?.()
  unmount = undefined
})

function mount({
  cards = [card('first'), card('second')],
  draft = '',
  steerHeld,
  editing = false,
  goalHolds = false,
  followUp = { action: 'queue', offersChoice: true }
}: Case = {}) {
  const settle: (() => void)[] = []
  const onSend = vi.fn(() => new Promise<boolean>((resolve) => settle.push(() => resolve(true))))
  const send = vi.fn()
  const pick = vi.fn()
  const onChangeText = vi.fn()
  function Composer() {
    const { steerHead } = useMobileNativeChatComposerTray({
      queued: { sessionKey: 'chat', cards, onSend, steerHeld, agentWorking: true },
      taskList: null,
      backgroundTasks: null,
      workerDock: [],
      workerApprovals: []
    })
    const keyboard = mobileNativeChatComposerKeyboard({
      pickFirst: null,
      editing,
      hasDraft: draft !== '',
      followUp,
      steerHead: goalHolds ? undefined : steerHead,
      send
    })
    return (
      <MobileNativeChatComposerField
        value={draft}
        skillToken={null}
        onChangeText={onChangeText}
        multiline
        {...keyboard}
      />
    )
  }
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  act(() => root.render(<Composer />))
  unmount = () => {
    act(() => root.unmount())
    container.remove()
  }
  const field = container.querySelector('textarea')!
  const press = (init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
      ...init
    })
    act(() => {
      field.dispatchEvent(event)
    })
    return event.defaultPrevented
  }
  const finish = () =>
    act(async () => {
      settle.splice(0).forEach((done) => done())
    })
  return { field, press, finish, onSend, send, pick, onChangeText }
}

it('sends the first queued message on Ctrl+Shift+Enter and leaves the draft alone', () => {
  const { field, press, onSend, send, onChangeText } = mount({ draft: 'still writing' })
  expect(press()).toBe(true)
  expect(onSend.mock.calls).toEqual([['first']])
  expect(send).not.toHaveBeenCalled()
  expect(onChangeText).not.toHaveBeenCalled()
  expect(field.value).toBe('still writing')
})

it('steers the first message whichever way a plain follow-up goes', () => {
  const { press, onSend } = mount({ followUp: { action: 'steer', offersChoice: false } })
  press()
  expect(onSend).toHaveBeenCalledTimes(1)
})

it('sends once for a held chord, and once while that message is on its way', async () => {
  const { press, finish, onSend } = mount()
  press()
  expect(press({ repeat: true })).toBe(true)
  press()
  expect(onSend).toHaveBeenCalledTimes(1)
  await finish()
  expect(press({ repeat: true })).toBe(true)
  expect(onSend).toHaveBeenCalledTimes(1)
  press()
  expect(onSend).toHaveBeenCalledTimes(2)
})

it.each<[string, Case]>([
  ['the queue is empty', { cards: [] }],
  [
    "the first message can't be sent yet",
    { cards: [card('first', { waitsForAgent: true, waitReason: 'permission' }), card('second')] }
  ],
  ['sending into the turn is held', { steerHeld: true }],
  ['a sent message is being edited', { editing: true }],
  ['a goal takes the follow-ups', { goalHolds: true }]
])('does nothing, not even a line break, when %s', (_case, state) => {
  const { press, onSend, send, onChangeText } = mount({ draft: 'still writing', ...state })
  expect(press()).toBe(true)
  expect(onSend).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
  expect(onChangeText).not.toHaveBeenCalled()
})

it('leaves other Enter presses to the field, and Ctrl+Enter to the draft', () => {
  const { press, onSend, send } = mount({ draft: 'still writing' })
  for (const init of [
    { ctrlKey: false },
    { altKey: true },
    { metaKey: true },
    { isComposing: true }
  ]) {
    expect(press(init)).toBe(false)
  }
  expect(send).not.toHaveBeenCalled()
  expect(press({ shiftKey: false })).toBe(true)
  expect(send.mock.calls).toEqual([[{ alternate: true }]])
  expect(onSend).not.toHaveBeenCalled()
})
