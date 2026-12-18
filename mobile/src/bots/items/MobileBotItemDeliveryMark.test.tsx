import { createElement } from 'react'
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import { botItemDeliveryAsk } from '../../../../src/shared/bots/bot-item-delivery'
import { makeTestBotItem } from '../../../../src/shared/bots/bot-item.test-fixture'
import type { BotItemEvent } from '../../../../src/shared/bots/bot-items'
import { MobileBotItemCommentCard } from './MobileBotItemCommentCard'
import { MobileBotItemPageHeader } from './MobileBotItemPageHeader'

// A delivery's revision on the phone: the item page's subtitle names the newest one ("Needs you · Local
// only · v2"), and each delivery in Activity keeps its own quietly beside its time.

vi.mock('react-native', () => ({
  Animated: {
    View: 'AnimatedView',
    Value: class {
      interpolate() {
        return 0
      }
    },
    timing: () => ({ start: () => {} }),
    sequence: () => ({ start: () => {} })
  },
  Pressable: 'Pressable',
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  Text: 'Text',
  View: 'View',
  Platform: { OS: 'ios', select: (o: Record<string, unknown>) => o.ios }
}))
vi.mock('lucide-react-native', () => ({
  ChevronDown: 'ChevronDown',
  ChevronUp: 'ChevronUp',
  CircleAlert: 'CircleAlert',
  UserRound: 'UserRound'
}))
vi.mock('../../components/nav-bar/SheetHeader', () => ({ SheetHeader: 'SheetHeader' }))
vi.mock('../../components/nav-bar/NavBarButton', () => ({ NavBarButton: 'NavBarButton' }))
vi.mock('../../components/list/ListGroup', () => ({ LIST_ROW_PADDING: 16 }))
vi.mock('../MobileBotAvatar', () => ({ MobileBotAvatar: 'MobileBotAvatar' }))
vi.mock('../../source-control/review/pull-request/comments/PrCommentAvatar', () => ({
  PrCommentAvatar: 'PrCommentAvatar'
}))
vi.mock('../../session/native-chat/transcript/message-content/MobileNativeChatMarkdown', () => ({
  MobileNativeChatMarkdown: 'Markdown'
}))
vi.mock('./MobileBotItemCommentAttachments', () => ({
  mobileBotItemCommentWords: (data: Record<string, unknown>) => String(data.text ?? ''),
  MobileBotItemCommentAttachments: 'Attachments'
}))
vi.mock('./MobileBotItemQuestionLines', () => ({ MobileBotItemQuestionLines: 'QuestionLines' }))
vi.mock('./MobileBotItemReplyQuote', () => ({ MobileBotItemReplyQuote: 'ReplyQuote' }))
vi.mock('./bot-item-prose-scale', () => ({
  useBotItemProse: () => ({ textScale: 1, lineSpacing: 1 })
}))
vi.mock('../../session/native-chat/transcript/messages/use-mobile-message-time', () => ({
  useMobileMessageTime: () => ({ label: () => '9:00', full: () => 'Today at 9:00' })
}))

let tree: ReactTestRenderer | null = null

afterEach(() => {
  const shown = tree
  if (shown) {
    act(() => shown.unmount())
  }
  tree = null
})

function mount(element: React.ReactElement): ReactTestInstance {
  act(() => {
    tree = create(element)
  })
  return tree!.root
}

const isHost = (node: { type: unknown }, name: string): boolean => node.type === name

function textOf(node: ReactTestInstance): string {
  return node.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('')
}

function styleOf(node: ReactTestInstance): Record<string, unknown> {
  return Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean))
}

const header = (item: Parameters<typeof MobileBotItemPageHeader>[0]['item']) =>
  mount(
    createElement(MobileBotItemPageHeader, { item, stepper: null, online: true, onBack: () => {} })
  ).find((node) => isHost(node, 'SheetHeader')).props.subtitle

it('names the newest delivery’s revision and how far it got under the item’s number', () => {
  const deliveries = [
    { rev: 1, deliveryId: 'e4', deliveredAt: 1, outcome: 'changes-requested' as const },
    {
      rev: 2,
      deliveryId: 'e9',
      deliveredAt: 2,
      maturity: 'local-only' as const,
      outcome: 'pending' as const
    }
  ]
  expect(header({ number: 4, status: 'needs_you', deliveries })).toBe('Needs you · Local only · v2')
  act(() => tree!.unmount())
  tree = null
  expect(header({ number: 4, status: 'working' })).toBe('In progress')
})

it('keeps each delivery’s revision beside its time, unpushed work in the warning tone', () => {
  const item = makeTestBotItem(4)
  const delivery = (revision: Record<string, unknown> | null): BotItemEvent => ({
    id: 'e9',
    kind: 'commented',
    actor: { kind: 'bot', botId: item.owner.botId, chatId: 'chat' },
    at: 1_000,
    data: {
      text: 'Fixed the flaky test.',
      ask: botItemDeliveryAsk('Fixed the flaky test.'),
      ...(revision ? { revision } : {})
    }
  })
  const card = (event: BotItemEvent) =>
    mount(
      createElement(MobileBotItemCommentCard, {
        viewer: {},
        item,
        entry: { event, replyTo: undefined, waiting: false },
        attachments: { client: null },
        botAvatar: { kind: 'text', text: 'B' }
      })
    )
  const marks = (root: ReactTestInstance) =>
    root.findAll((node) => node.props.testID === 'bot-item-delivery-mark' && isHost(node, 'Text'))
  const [mark] = marks(card(delivery({ rev: 2, maturity: 'local-only' })))
  expect(textOf(mark!)).toBe('Local only · v2')
  const unpushed = styleOf(mark!).color
  expect(unpushed).toBeTruthy()
  act(() => tree!.unmount())
  const [merged] = marks(card(delivery({ rev: 3, maturity: 'merged' })))
  expect(textOf(merged!)).toBe('Merged · v3')
  expect(styleOf(merged!).color).not.toBe(unpushed)
  act(() => tree!.unmount())
  // A delivery from before revisions shows none.
  expect(marks(card(delivery(null)))).toEqual([])
})
