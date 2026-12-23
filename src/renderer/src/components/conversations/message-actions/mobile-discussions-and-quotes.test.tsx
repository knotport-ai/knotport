// @vitest-environment happy-dom
// Mobile anchors discussions by the server's message ID and sends quotes as a bare reply target.
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { useCallback, useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { UnifiedGroupChatView } from '@/components/bots/UnifiedGroupChat'
import { ContactChatTranscriptBody } from '@/components/people/ContactChatTranscriptScroll'
import { useContactChatMessageFlow } from '@/components/people/use-contact-chat-message-flow'
import { fixtureContacts } from '@/component-fixtures/fixture-people'
import type { ConversationTranscriptControl } from '@/lib/list-interaction/chat-transcript-window'
import { useAppStore } from '@/store'
import { clearPersistedConversationThreads } from '@/store/slices/ui/conversation-threads'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type GroupConversationView,
  type MessageView
} from '../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import type { ConversationDelegationsState } from '../use-conversation-delegations'
import { resetConversationMessageStateForTest } from './conversation-message-state-store'
import { extractMessageThread, withReplyQuotes } from './message-quote-model'

vi.mock('@/lib/bot-catalog', () => ({ useBots: () => [], readBots: () => [] }))
vi.mock('@/lib/bot-group-list', () => ({ useBotGroups: () => [] }))

const ME = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const PEER = fixtureContacts(1)[0]!
const CONVERSATION_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const THREAD_ID = '0193a600-9999-7000-8000-000000000001'
const clientId = (n: number) =>
  ClientMessageIdSchema.parse(`0193a600-0000-7000-8000-00000000000${n}`)
const serverId = (n: number) =>
  ServerMessageIdSchema.parse(`0193a600-5555-7000-8000-00000000000${n}`)

function message(n: number, body: string, overrides: Partial<MessageView> = {}): MessageView {
  return {
    clientId: clientId(n),
    serverId: serverId(n),
    serverSeq: n,
    conversationId: CONVERSATION_ID,
    senderId: PEER.id,
    senderKind: 'person',
    senderBotId: null,
    kind: 'text',
    body,
    metadata: {},
    createdAt: `2026-12-08T00:00:0${n}Z`,
    state: 'delivered',
    failureReason: null,
    ...overrides
  }
}

const threadMetadata = (anchorId: string) => ({
  thread: { version: 1, id: THREAD_ID, title: 'Always online', anchor_message_id: anchorId }
})

const ANCHOR = message(1, 'Why do you always show as online')
/** What both mobile apps send inside a discussion: the thread, plus the anchor as the reply target. */
const DISCUSSION = [
  ANCHOR,
  message(2, 'First mobile reply', {
    replyToMessageId: ANCHOR.serverId,
    metadata: threadMetadata(ANCHOR.serverId!)
  }),
  message(3, 'Second mobile reply', {
    replyToMessageId: serverId(2),
    metadata: threadMetadata(ANCHOR.serverId!)
  })
]

const GROUP: GroupConversationView = {
  id: CONVERSATION_ID,
  kind: 'group',
  title: 'Team chat',
  groupAvatarAsset: null,
  origin: 'native',
  syncState: 'synced',
  folderWorkspaceId: null,
  speakingMode: 'when_mentioned',
  closedAt: null,
  closedByAccountId: null,
  members: [ME, PEER.id].map((accountId, index) => ({
    kind: 'person' as const,
    accountId,
    displayName: index === 0 ? 'Me' : PEER.name,
    avatarUrl: null,
    role: index === 0 ? ('owner' as const) : ('member' as const),
    membershipState: 'active' as const,
    lastDeliveredSequence: 4,
    lastReadSequence: 4,
    joinedAt: '2026-12-08T00:00:00Z',
    leftAt: null
  })),
  botMembers: [],
  latestSequence: 4,
  deliveredSequence: 4,
  readSequence: 4,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: 0,
  updatedAt: '2026-12-08T00:05:00Z'
}

const DELEGATIONS: ConversationDelegationsState = {
  delegations: [],
  byOriginMessageId: new Map(),
  byId: new Map(),
  busyId: null,
  actions: {
    onAccept: async () => {},
    onAskBack: async () => {},
    onAnswer: async () => {},
    onComplete: async () => {},
    onDecline: async () => {},
    onWithdraw: async () => {}
  },
  createDelegation: async () => null,
  refresh: async () => {}
}

type ChatProps = {
  messages: readonly MessageView[]
  onSend: (metadata: Record<string, unknown> | undefined) => void
}

/** ContactChat's transcript wiring around the real message flow. */
function PeopleChat({ messages, onSend }: ChatProps): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottomRef = useRef(true)
  const controlRef = useRef<ConversationTranscriptControl | null>(null)
  const inputRef = useRef(null)
  const reveal = useCallback((id: string) => controlRef.current?.revealMessage(id), [])
  const flow = useContactChatMessageFlow({
    accountId: ME,
    person: PEER,
    conversation: null,
    messages,
    ownBots: [],
    scrollRef,
    onRevealMessage: reveal,
    inputRef,
    onDiscard: vi.fn()
  })
  return (
    <>
      <ContactChatTranscriptBody
        origin={flow.origin}
        activeThread={flow.activeThread}
        pinnedMessages={[]}
        reachable
        error={null}
        loadingInitial={false}
        scrollRef={scrollRef}
        stickToBottomRef={stickToBottomRef}
        hasMore={false}
        loadingEarlier={false}
        messages={flow.visibleMessages}
        activeRuns={[]}
        conversation={null}
        ownBots={[]}
        accountId={ME}
        person={PEER}
        delegations={DELEGATIONS}
        mentionHints={flow.mentionHints}
        highlightedMessageId={flow.interactions.highlightedMessageId}
        anchoredDiscussionsByMessageId={
          flow.activeThread ? undefined : flow.anchoredDiscussionsByMessageId
        }
        selectionMode={false}
        selectedIds={new Set()}
        transcriptControlRef={controlRef}
        onHighlightMessage={flow.interactions.highlightMessage}
        onToggleSelect={vi.fn()}
        onJumpToMessage={flow.interactions.jumpToMessage}
        onOpenDiscussionThread={flow.openDiscussionThread}
        onUnpin={vi.fn()}
        onLoadEarlier={vi.fn()}
        onRetry={vi.fn()}
        onDiscard={vi.fn()}
        onReply={vi.fn()}
      />
      <textarea
        onKeyDown={() => onSend(flow.enrichSendMetadata(undefined))}
        aria-label="Composer"
      />
    </>
  )
}

function GroupChat({ messages, onSend }: ChatProps): React.JSX.Element {
  return (
    <UnifiedGroupChatView
      group={GROUP}
      accountId={ME}
      messages={messages}
      localBots={[]}
      onSend={(_text, _mentions, metadata) => onSend(metadata)}
      onRetry={() => {}}
      onDiscard={() => {}}
      onManageMembers={() => {}}
    />
  )
}

beforeEach(() => {
  resetConversationMessageStateForTest()
  clearPersistedConversationThreads()
  useAppStore.setState(useAppStore.getInitialState(), true)
})
afterEach(cleanup)

describe.each([
  { name: 'People 1:1 chat', Chat: PeopleChat },
  { name: 'Group chat', Chat: GroupChat }
])('$name', ({ Chat }) => {
  function mount(messages: readonly MessageView[]) {
    const onSend = vi.fn<ChatProps['onSend']>()
    const { container } = render(
      <TooltipProvider>
        <Chat messages={messages} onSend={onSend} />
      </TooltipProvider>
    )
    const row = (n: number) =>
      container.querySelector<HTMLElement>(`[data-native-chat-message-id="${clientId(n)}"]`)
    return { container, onSend, row }
  }

  it.each([
    { anchoredBy: 'server ID (mobile)', anchorId: ANCHOR.serverId! },
    { anchoredBy: 'client ID (older Desktop)', anchorId: ANCHOR.clientId }
  ])('opens a discussion anchored by $anchoredBy and replies inside it', async ({ anchorId }) => {
    const messages = DISCUSSION.map((entry) =>
      entry === ANCHOR ? entry : { ...entry, metadata: threadMetadata(anchorId) }
    )
    const { container, onSend, row } = mount(messages)

    const chip = row(1)!.querySelector<HTMLElement>('[data-message-discussion-link]')!
    expect(chip.getAttribute('data-discussion-reply-count')).toBe('2')
    expect(row(2)).toBeNull()

    fireEvent.click(chip)
    expect(row(2)!.textContent).toContain('First mobile reply')
    expect(row(3)!.textContent).toContain('Second mobile reply')
    // The anchor tops the discussion already; only a reply to another message in it is a quote.
    expect(row(2)!.querySelector('[data-message-quote-header]')).toBeNull()
    expect(row(3)!.querySelector('[data-message-quote-header]')?.textContent).toContain(
      'First mobile reply'
    )

    const composer = container.querySelector('textarea')!
    fireEvent.change(composer, { target: { value: 'Reply from Desktop' } })
    fireEvent.keyDown(composer, { key: 'Enter' })
    expect(extractMessageThread(onSend.mock.calls[0]?.[0])).toMatchObject({
      id: THREAD_ID,
      anchorMessageId: anchorId
    })

    fireEvent.click(container.querySelector('[data-thread-anchor-jump]')!)
    await waitFor(() => expect(row(1)?.getAttribute('data-message-highlighted')).toBe('true'))
  })

  it('shows a mobile quote that only names its reply target', async () => {
    const { row } = mount([
      message(1, 'Deploy opens at 6pm'),
      message(2, 'Testing quotes', { senderId: ME, replyToMessageId: serverId(1) })
    ])
    const header = row(2)!.querySelector<HTMLElement>('[data-message-quote-header]')!
    expect(header.textContent).toContain(PEER.name)
    expect(header.textContent).toContain('Deploy opens at 6pm')
    fireEvent.click(header)
    await waitFor(() => expect(row(1)?.getAttribute('data-message-highlighted')).toBe('true'))
  })

  it('keeps the quote a Desktop message carries', () => {
    const { row } = mount([
      message(1, 'Edited since'),
      message(2, 'Desktop quote', {
        replyToMessageId: serverId(1),
        metadata: {
          quote: {
            version: 1,
            message_id: clientId(1),
            author_name: 'Riya',
            snippet: 'As it was quoted'
          }
        }
      })
    ])
    const header = row(2)!.querySelector('[data-message-quote-header]')!
    expect(header.textContent).toContain('Riya')
    expect(header.textContent).toContain('As it was quoted')
  })
})

it('reuses a mobile discussion when it is opened from the message menu', () => {
  const origin = {
    kind: 'group' as const,
    accountId: ME,
    originId: CONVERSATION_ID,
    conversationId: CONVERSATION_ID
  }
  const store = useAppStore.getState()
  store.hydrateConversationThreadsFromMessages(origin, DISCUSSION)
  const opened = store.openMessageDiscussion(origin, {
    messageId: ANCHOR.serverId!,
    clientMessageId: ANCHOR.clientId,
    snippet: ANCHOR.body
  })
  expect(opened.id).toBe(THREAD_ID)
})

describe('withReplyQuotes', () => {
  const quoteOf = (target: MessageView) => ({
    messageId: target.clientId,
    authorName: 'Riya',
    snippet: target.body
  })

  it('keeps message identity across renders, so rows and heights stay cached', () => {
    const messages = [message(1, 'Target'), message(2, 'Reply', { replyToMessageId: serverId(1) })]
    const first = withReplyQuotes(messages, messages, quoteOf)
    const second = withReplyQuotes(messages, messages, quoteOf)
    expect(first[0]).toBe(messages[0])
    expect(first[1]).not.toBe(messages[1])
    expect(second[1]).toBe(first[1])
  })

  it('leaves bot replies and replies to unloaded messages alone', () => {
    const messages = [
      message(1, 'Target'),
      message(2, 'Bot answer', {
        senderKind: 'bot',
        senderBotId: BotIdSchema.parse('bot_scout'),
        kind: 'bot_reply',
        replyToMessageId: serverId(1)
      }),
      message(3, 'Reply', { replyToMessageId: serverId(9) })
    ]
    expect(withReplyQuotes(messages, messages, quoteOf)).toEqual(messages)
  })
})
