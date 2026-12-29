// @vitest-environment happy-dom
// People 1:1 and Group transcripts carry the same timeline drum at their right edge.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { fixtureContacts } from '../../component-fixtures/fixture-people'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  DelegationIdSchema,
  ServerMessageIdSchema,
  type DirectConversationView,
  type GroupBotMemberView,
  type GroupConversationView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import type { TimelineFilter } from '../native-chat/viewport/timeline/timeline-item'
import {
  fakeTimelineFrames,
  type TimelineFrames
} from '../native-chat/viewport/timeline/timeline-frames.test-fixture'
import { TimelineLink, TimelineLinkContext } from '../native-chat/viewport/timeline/timeline-link'
import { UnifiedGroupTranscript } from '../bots/UnifiedGroupTranscript'
import { conversationTimelineItems } from '../conversations/timeline/conversation-timeline-items'
import type { ConversationDelegationsState } from '../conversations/use-conversation-delegations'
import { ContactChatTranscriptBody } from './ContactChatTranscriptBody'
import { discussionView } from './delegations/discussion-test-data'

const ME = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const PEER = fixtureContacts(1)[0]!
const BOT_ID = BotIdSchema.parse('bot_reviewer')
const CONVERSATION_ID = ConversationIdSchema.parse('0193a601-2200-7000-9001-000000000077')
const VIEWPORT = 500
const ROW = 150
let content = 2000

function message(seq: number, overrides: Partial<MessageView> = {}): MessageView {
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
    failureReason: null,
    ...overrides
  }
}

const VOICE = { attachments: [{ kind: 'voice', mimeType: 'audio/webm', durationMs: 4000 }] }
const FILE = { attachments: [{ kind: 'file', name: 'rollout-plan.pdf' }] }

/** Peer text, own text, a bot's reply to it, a voice note, an unnamed blank, a file. */
const MESSAGES = [
  message(1, { body: 'Can you check the rollout?' }),
  message(2, { body: '@Reviewer is the build green?' }),
  message(3, {
    senderId: ME,
    senderKind: 'bot',
    senderBotId: BOT_ID,
    kind: 'bot_reply',
    body: 'All **checks** passed.'
  }),
  message(5, { body: '', metadata: VOICE }),
  message(7, { body: '' }),
  message(9, { body: '', metadata: FILE })
]

const BOT_MEMBER: GroupBotMemberView = {
  kind: 'bot',
  botId: BOT_ID,
  ownerAccountId: ME,
  invitedByAccountId: ME,
  displayName: 'Reviewer',
  avatarDescriptor: {
    source: 'generated',
    style: 'default',
    seed: 'reviewer',
    rendererVersion: null,
    uploadedAsset: null,
    version: 1
  },
  agentKind: 'claude',
  accessScope: 'participant_conversations',
  mentionableBy: 'members',
  speakingMode: 'when_mentioned',
  membershipState: 'active',
  hostOnline: true,
  joinedAt: '2026-12-08T00:00:00Z',
  leftAt: null
}

const SUMMARY = {
  id: CONVERSATION_ID,
  latestSequence: 9,
  deliveredSequence: 9,
  readSequence: 9,
  unreadCount: 0,
  lastMessage: null,
  updatedAt: '2026-12-08T18:09:00Z',
  botMembers: [BOT_MEMBER]
}

const DIRECT: DirectConversationView = {
  ...SUMMARY,
  peerAccountId: PEER.id,
  peerActive: true,
  peerDeliveredSequence: 9,
  peerReadSequence: 9,
  readOutboxSequence: 9
}

const GROUP: GroupConversationView = {
  ...SUMMARY,
  kind: 'group',
  title: 'Team chat',
  groupAvatarAsset: null,
  origin: 'native',
  syncState: 'synced',
  folderWorkspaceId: null,
  speakingMode: 'when_mentioned',
  closedAt: null,
  closedByAccountId: null,
  needsYouCount: 0,
  sidebarOrder: 0,
  members: [ME, PEER.id].map((accountId, index) => ({
    kind: 'person' as const,
    accountId,
    displayName: index === 0 ? 'You' : PEER.name,
    avatarUrl: null,
    role: index === 0 ? ('owner' as const) : ('member' as const),
    membershipState: 'active' as const,
    lastDeliveredSequence: 9,
    lastReadSequence: 9,
    joinedAt: '2026-12-08T00:00:00Z',
    leftAt: null
  }))
}

function delegationsState(delegations: readonly DelegationView[]): ConversationDelegationsState {
  return {
    delegations: [...delegations],
    byOriginMessageId: new Map(delegations.map((entry) => [entry.originMessageId, entry])),
    byId: new Map(delegations.map((entry) => [entry.id, entry])),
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
}

const NO_DELEGATIONS: readonly DelegationView[] = []

type ChatProps = { messages: readonly MessageView[]; delegations?: readonly DelegationView[] }

function PeopleChat({ messages, delegations = NO_DELEGATIONS }: ChatProps): React.JSX.Element {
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
      conversation={DIRECT}
      ownBots={[]}
      accountId={ME}
      person={PEER}
      delegations={delegationsState(delegations)}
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

function GroupChat({ messages, delegations = NO_DELEGATIONS }: ChatProps): React.JSX.Element {
  return (
    <UnifiedGroupTranscript
      group={GROUP}
      accountId={ME}
      messages={messages}
      localBots={[]}
      activeRuns={[]}
      delegations={delegations}
      onRetry={vi.fn()}
      onDiscard={vi.fn()}
      onReply={vi.fn()}
    />
  )
}

let frames: TimelineFrames
let width = 900

/** happy-dom lays nothing out: rows are ROW px tall, in order, inside a VIEWPORT-tall scroller. */
beforeEach(() => {
  content = 2000
  width = 900
  frames = fakeTimelineFrames()
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(VIEWPORT)
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => content)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const rows = Array.from(
      document.querySelectorAll('[data-native-chat-message-id], [data-timeline-anchor]')
    )
    const index = rows.indexOf(this)
    if (index === -1) {
      return new DOMRect(0, 0, 900, VIEWPORT)
    }
    const scrolled = this.closest('[data-native-chat-scroll], [data-group-chat-scroll]')?.scrollTop
    return new DOMRect(0, index * ROW - (scrolled ?? 0), 900, ROW)
  })
  const rect = new DOMRect(0, 0, 900, ROW)
  const rects: DOMRectList = {
    length: 1,
    0: rect,
    item: (index) => (index === 0 ? rect : null),
    [Symbol.iterator]: () => [rect][Symbol.iterator]()
  }
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue(rects)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const slider = (): HTMLElement | null => screen.queryByRole('slider', { name: 'Chat timeline' })
const total = (): string | null | undefined =>
  document.querySelector('[data-timeline-total]')?.textContent

/** Walks to the message this many steps from the newest and returns its preview. */
function previewFromEnd(steps: number): string {
  fireEvent.keyDown(slider()!, { key: 'End' })
  for (let step = 0; step < steps; step += 1) {
    fireEvent.keyDown(slider()!, { key: 'ArrowUp' })
  }
  frames.settle()
  const card = document.querySelector('[data-timeline-preview]')!
  const [name, text] = [card.querySelector('span.truncate'), card.querySelector('p')]
  return `${name?.textContent}: ${text?.textContent}`
}

const flashed = (): Element | null => document.querySelector('[data-timeline-flash]')

let link = new TimelineLink()

function renderChat(chat: React.JSX.Element): void {
  link = new TimelineLink()
  render(
    <TooltipProvider>
      <TimelineLinkContext
        value={{ link, chatKey: null, searchOpen: false, closeSearch: () => {} }}
      >
        {chat}
      </TimelineLinkContext>
    </TooltipProvider>
  )
  frames.settle()
}

/** What the search popover asks for; `all` with no words is a search that is cleared. */
function search(filter: TimelineFilter): void {
  act(() => link.update({ search: { filter, query: '' } }))
  frames.settle()
}

const CHATS = [
  { name: 'People 1:1 chat', Chat: PeopleChat, scroller: '[data-native-chat-scroll]' },
  { name: 'Group chat', Chat: GroupChat, scroller: '[data-group-chat-scroll]' }
]

describe.each(CHATS)('$name timeline', ({ Chat, scroller }) => {
  function mount(messages: readonly MessageView[] = MESSAGES): HTMLElement {
    renderChat(<Chat messages={messages} />)
    return document.querySelector<HTMLElement>(scroller)!
  }

  it('counts what people sent, beside the scroller and clear of its text', () => {
    const box = mount()
    // Neither the unnamed blank nor the bot's reply gets a tick.
    expect(total()).toBe('4')
    expect(box.contains(slider())).toBe(false)
    expect(box.firstElementChild?.className).toMatch(/\bpx-11\b/)
  })

  it('previews the sender with their text, and names for media', () => {
    mount()
    expect([3, 2, 1, 0].map(previewFromEnd)).toEqual([
      `${PEER.name}: Can you check the rollout?`,
      'You: @Reviewer is the build green?',
      `${PEER.name}: Voice message`,
      `${PEER.name}: rollout-plan.pdf`
    ])
  })

  it("reaches bot replies too while a search is on, then only people's messages again", () => {
    mount()
    search('files')
    expect(total()).toBe('5')
    expect([4, 3, 2, 1, 0].map(previewFromEnd)).toEqual([
      `${PEER.name}: Can you check the rollout?`,
      'You: @Reviewer is the build green?',
      'Reviewer: All checks passed.',
      `${PEER.name}: Voice message`,
      `${PEER.name}: rollout-plan.pdf`
    ])
    search('all')
    expect(total()).toBe('4')
  })

  it('goes to the exact message and tints its row', () => {
    const box = mount()
    previewFromEnd(2)
    const row = document.querySelector(`[data-native-chat-message-id="${MESSAGES[1]!.clientId}"]`)
    expect(flashed()).toBe(row)
    // The row rests on the reading line, level with the bar.
    expect(box.scrollTop / (content - VIEWPORT)).toBeCloseTo(ROW / content, 2)
  })

  it('hides with fewer than three messages, and in a pane too narrow for it', () => {
    mount(MESSAGES.slice(0, 2))
    expect(slider()).toBeNull()
    cleanup()
    width = 480
    const box = mount()
    expect(slider()).toBeNull()
    expect(box.firstElementChild?.className).not.toMatch(/\bpx-11\b/)
  })

  it('reaches messages in a windowed transcript that have no row in the DOM', () => {
    const long = Array.from({ length: 200 }, (_, index) => message(index + 1))
    const box = mount(long)
    expect(document.querySelector('[data-virtualized-transcript]')).not.toBeNull()
    expect(total()).toBe('200')
    fireEvent.keyDown(slider()!, { key: 'Home' })
    frames.settle()
    expect(box.scrollTop).toBe(0)
    expect(slider()!.getAttribute('aria-valuenow')).toBe('1')
  })
})

describe('People 1:1 chat delegations', () => {
  const origin = message(11, { kind: 'delegation', body: '' })
  const delegation: DelegationView = {
    id: DelegationIdSchema.parse('660e8400-e29b-41d4-a716-446655440999'),
    conversationId: CONVERSATION_ID,
    originMessageId: origin.serverId!,
    clientOperationId: '770e8400-e29b-41d4-a716-446655440888',
    fromKind: 'person',
    fromAccountId: PEER.id,
    fromBotId: null,
    toKind: 'bot',
    toAccountId: ME,
    toBotId: BOT_ID,
    passedFromBotId: null,
    purpose: 'handoff',
    subject: 'Verify release artifacts',
    details: '',
    passToOwner: false,
    state: 'done',
    resumeTo: null,
    questionText: null,
    questionAskerKind: null,
    questionAskerId: null,
    resultText: 'Verified.',
    resultAttachmentIds: [],
    declineReason: null,
    version: 1,
    createdAt: origin.createdAt,
    updatedAt: origin.createdAt,
    settledAt: origin.createdAt
  }
  const mount = (delegations: readonly DelegationView[]): void =>
    renderChat(<PeopleChat messages={[...MESSAGES, origin]} delegations={delegations} />)

  it('jumps to the delegation card and previews its subject once a search shows it', () => {
    mount([delegation])
    expect(total()).toBe('4')
    search('decisions')
    expect(previewFromEnd(0)).toBe(`${PEER.name}: Verify release artifacts`)
    expect(flashed()?.getAttribute('data-timeline-anchor')).toBe(origin.clientId)
  })

  it('gives no stop of its own to a card a person worded, before a search', () => {
    const worded = { ...origin, body: 'Please verify the release' }
    renderChat(<PeopleChat messages={[...MESSAGES, worded]} delegations={[delegation]} />)
    expect(total()).toBe('4')
    search('decisions')
    expect(total()).toBe('6')
    expect(previewFromEnd(0)).toBe(`${PEER.name}: Verify release artifacts`)
  })

  it('gives a delegation a bot opened its own stop instead of reading it as a reply', () => {
    renderChat(
      <PeopleChat
        messages={[
          ...MESSAGES,
          { ...origin, senderKind: 'bot', senderBotId: BOT_ID, body: 'Handing this over' }
        ]}
        delegations={[{ ...delegation, fromKind: 'bot', fromAccountId: ME, fromBotId: BOT_ID }]}
      />
    )
    // Its bot asked for it, no person, so only a search shows it.
    expect(total()).toBe('4')
    search('decisions')
    expect(total()).toBe('6')
    expect(previewFromEnd(0)).toBe('Reviewer: Verify release artifacts')
  })

  it('gives no stop to a delegation that has no card to show', () => {
    mount([])
    expect(total()).toBe('4')
  })

  const read = (
    messages: readonly MessageView[],
    delegations: readonly DelegationView[] = NO_DELEGATIONS
  ): (boolean | undefined)[] =>
    conversationTimelineItems({
      roster: GROUP,
      accountId: ME,
      messages,
      delegations,
      attachmentText: () => ''
    }).map(({ humanRequest }) => humanRequest)

  it('takes a message for a request only when a person is known to have sent it', () => {
    expect(
      read([
        message(1),
        message(2, { senderKind: 'bot', senderBotId: BOT_ID }),
        message(3, { kind: 'bot_reply' }),
        message(4, { senderBotId: BOT_ID }),
        message(5, { senderKind: undefined }),
        message(6, { senderBotId: null })
      ])
    ).toEqual([true, false, false, false, false, true])
    expect(
      read([
        message(1, { kind: 'event' }),
        message(2, { kind: 'bot_invite_request' }),
        message(3, { senderKind: 'system' }),
        message(4, { deletedAt: '2026-12-08T18:10:00Z' })
      ])
    ).toEqual([])
  })

  it('takes no card for a request, whoever opened it', () => {
    const botCard: DelegationView = {
      ...delegation,
      fromKind: 'bot',
      fromAccountId: ME,
      fromBotId: BOT_ID
    }
    const discussion: DelegationView = { ...botCard, discussion: discussionView() }
    const words = { ...origin, body: '@Reviewer talk it over' }
    const byBot = { ...words, senderKind: 'bot' as const, senderBotId: BOT_ID }
    for (const [opener, card] of [
      [words, discussion],
      [byBot, discussion],
      [origin, discussion],
      [origin, delegation],
      [origin, botCard],
      [byBot, botCard]
    ] as const) {
      expect(read([opener], [card])).toEqual([undefined])
    }
  })

  it("keeps a person's words that a group draws as their message, not as a card", () => {
    const words = { ...origin, body: 'Please verify the release' }
    const items = (delegationsAreCards: boolean) =>
      conversationTimelineItems({
        roster: GROUP,
        accountId: ME,
        messages: [words],
        delegations: [delegation],
        delegationsAreCards,
        attachmentText: () => ''
      }).map(({ text, humanRequest }) => [text, humanRequest])
    expect(items(false)).toEqual([['Please verify the release', true]])
    // A 1:1 chat draws the same message as its delegation's card.
    expect(items(true)).toEqual([['Verify release artifacts', undefined]])
  })

  it('leaves the request that a discussion answers its tick beside the card', () => {
    const ask = message(12, { body: '@Reviewer @Writer agree on a date' })
    const opened = { ...origin, senderKind: 'bot' as const, senderBotId: BOT_ID, body: 'A date' }
    const discussion: DelegationView = {
      ...delegation,
      fromKind: 'bot',
      fromAccountId: ME,
      fromBotId: BOT_ID,
      discussion: discussionView()
    }
    expect(read([ask, opened], [discussion])).toEqual([true, undefined])
  })
})
