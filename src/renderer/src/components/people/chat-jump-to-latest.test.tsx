// @vitest-environment happy-dom
// People 1:1 and Group transcripts float the shared Jump to latest button over their end, as Agent and
// Bot chats do: hidden at the latest message, offered once the reader scrolls up, and a click resumes following.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { fixtureContacts } from '../../component-fixtures/fixture-people'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type GroupConversationView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { UnifiedGroupTranscript } from '../bots/UnifiedGroupTranscript'
import type { ConversationDelegationsState } from '../conversations/use-conversation-delegations'
import { ContactChatTranscriptBody } from './ContactChatTranscriptScroll'

const ME = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const PEER = fixtureContacts(1)[0]!
const CONVERSATION_ID = ConversationIdSchema.parse('0193a601-2200-7000-9001-000000000077')
const CONTENT = 2000
const VIEWPORT = 400
const END = CONTENT - VIEWPORT

function message(seq: number): MessageView {
  const hex = seq.toString(16).padStart(4, '0')
  return {
    clientId: ClientMessageIdSchema.parse(`0193a601-2200-7000-9001-aabbccdd${hex}`),
    serverId: ServerMessageIdSchema.parse(`0193a601-2200-7000-9001-aabbccde${hex}`),
    conversationId: CONVERSATION_ID,
    serverSeq: seq,
    senderId: seq % 2 ? PEER.id : ME,
    senderKind: 'person',
    kind: 'text',
    body: `Message ${seq}`,
    createdAt: new Date(Date.UTC(2026, 11, 8, 18, seq)).toISOString(),
    state: 'read',
    failureReason: null
  }
}

const MESSAGES = [1, 2, 3, 4].map(message)

const EMPTY_DELEGATIONS: ConversationDelegationsState = {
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
  updatedAt: '2026-12-08T18:05:00Z'
}

/** ContactChat's transcript wiring: it owns the refs and the follow-the-end auto scroll. */
function PeopleChat({ messages }: { messages: readonly MessageView[] }): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottomRef = useRef(true)
  return (
    <ContactChatTranscriptBody
      origin={{ kind: 'people', accountId: ME, originId: PEER.id }}
      activeThread={null}
      pinnedMessages={[]}
      reachable
      error={null}
      loadingInitial={false}
      scrollRef={scrollRef}
      stickToBottomRef={stickToBottomRef}
      hasMore={false}
      loadingEarlier={false}
      messages={messages}
      activeRuns={[]}
      conversation={null}
      ownBots={[]}
      accountId={ME}
      person={PEER}
      delegations={EMPTY_DELEGATIONS}
      mentionHints={[]}
      highlightedMessageId={null}
      selectionMode={false}
      selectedIds={new Set()}
      onToggleSelect={vi.fn()}
      onJumpToMessage={vi.fn()}
      onUnpin={vi.fn()}
      onLoadEarlier={vi.fn()}
      onRetry={vi.fn()}
      onDiscard={vi.fn()}
      onReply={vi.fn()}
    />
  )
}

function GroupChat({ messages }: { messages: readonly MessageView[] }): React.JSX.Element {
  return (
    <UnifiedGroupTranscript
      group={GROUP}
      accountId={ME}
      messages={messages}
      localBots={[]}
      activeRuns={[]}
      delegations={[]}
      onRetry={vi.fn()}
      onDiscard={vi.fn()}
      onReply={vi.fn()}
    />
  )
}

const CHATS = [
  { name: 'People 1:1 chat', Chat: PeopleChat, scroller: '[data-native-chat-scroll]' },
  { name: 'Group chat', Chat: GroupChat, scroller: '[data-group-chat-scroll]' }
]

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe.each(CHATS)('$name Jump to latest', ({ Chat, scroller: scrollerSelector }) => {
  /** happy-dom lays nothing out: give the scroller a tall transcript, at its end, and record each
   *  programmatic scroll the way the browser reports it. */
  function mount() {
    const view = render(
      <TooltipProvider>
        <Chat messages={MESSAGES} />
      </TooltipProvider>
    )
    const scroller = view.container.querySelector<HTMLElement>(scrollerSelector)!
    const geometry = { content: CONTENT }
    let top = END
    const scrollTo = vi.fn()
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, get: () => geometry.content },
      clientWidth: { configurable: true, get: () => 600 },
      clientHeight: { configurable: true, get: () => VIEWPORT },
      scrollTop: {
        configurable: true,
        get: () => top,
        set: (value: number) => {
          top = Math.max(0, Math.min(value, geometry.content - VIEWPORT))
        }
      },
      scrollTo: { configurable: true, value: scrollTo }
    })
    const scrollReaderTo = (offset: number): void => {
      fireEvent.wheel(scroller, { deltaY: offset - scroller.scrollTop, cancelable: true })
    }
    const rerender = (messages: readonly MessageView[]): void =>
      view.rerender(
        <TooltipProvider>
          <Chat messages={messages} />
        </TooltipProvider>
      )
    return { scroller, geometry, scrollTo, scrollReaderTo, rerender }
  }

  function jump(): HTMLButtonElement {
    return document.querySelector<HTMLButtonElement>('[data-native-chat-jump-latest]')!
  }

  it('floats the shared button over the transcript box, hidden and inert at the latest message', () => {
    const { scroller, scrollReaderTo } = mount()
    scrollReaderTo(END)

    const button = jump()
    expect(button).not.toBeNull()
    expect(document.querySelectorAll('[data-native-chat-jump-latest]')).toHaveLength(1)
    // Beside the scroller, not in its content: it stays put above the composer as the reader scrolls.
    expect(scroller.contains(button)).toBe(false)
    expect(button.parentElement).toBe(scroller.parentElement)
    expect(button.parentElement?.className).toMatch(/\brelative\b/)
    expect(button.dataset.shown).toBe('false')
    expect(button.getAttribute('aria-hidden')).toBe('true')
    expect(button.inert).toBe(true)
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull()
  })

  it('appears once the reader scrolls up, and stays hidden within the end threshold', () => {
    const { scrollReaderTo } = mount()

    scrollReaderTo(END - 2)
    expect(jump().dataset.shown).toBe('false')

    scrollReaderTo(600)
    const button = screen.getByRole('button', { name: 'Jump to latest' })
    expect(button).toBe(jump())
    expect(button.dataset.shown).toBe('true')
    expect(button.inert).toBe(false)
    expect(button.hasAttribute('aria-hidden')).toBe(false)
  })

  it('jumps to the exact end and keeps following through new messages', () => {
    const { scroller, geometry, scrollReaderTo, rerender } = mount()
    scrollReaderTo(600)
    fireEvent.click(screen.getByRole('button', { name: 'Jump to latest' }))
    expect(scroller.scrollTop).toBe(END)
    expect(jump().dataset.shown).toBe('false')

    geometry.content += 300
    rerender([...MESSAGES, message(5)])
    expect(scroller.scrollTop).toBe(geometry.content - VIEWPORT)
  })

  it('keeps the reader in history until a gesture moves back to the bottom', () => {
    const { scroller, geometry, scrollReaderTo, rerender } = mount()
    scrollReaderTo(600)
    geometry.content += 300
    rerender([...MESSAGES, message(5)])
    expect(scroller.scrollTop).toBe(600)
    expect(jump().dataset.shown).toBe('true')

    scrollReaderTo(geometry.content - VIEWPORT)
    expect(jump().dataset.shown).toBe('false')
    geometry.content += 120
    rerender([...MESSAGES, message(5), message(6)])
    expect(scroller.scrollTop).toBe(geometry.content - VIEWPORT)
  })
})
