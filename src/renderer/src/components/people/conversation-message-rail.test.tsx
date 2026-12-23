// @vitest-environment happy-dom
// People 1:1 and Group transcripts carry the same message rail at their right edge.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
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
import { UnifiedGroupTranscript } from '../bots/UnifiedGroupTranscript'
import type { ConversationDelegationsState } from '../conversations/use-conversation-delegations'
import { ContactChatTranscriptBody } from './ContactChatTranscriptBody'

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

const scrollTo = vi.fn()

/** happy-dom lays nothing out: rows are ROW px tall, in order, inside a VIEWPORT-tall scroller. */
beforeEach(() => {
  content = 2000
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(VIEWPORT)
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => content)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const rows = Array.from(
      document.querySelectorAll('[data-native-chat-message-id], [data-group-rail-anchor]')
    )
    const index = rows.indexOf(this)
    return index === -1 ? new DOMRect(0, 0, 900, VIEWPORT) : new DOMRect(0, index * ROW, 900, ROW)
  })
  HTMLElement.prototype.scrollTo = scrollTo
  scrollTo.mockReset()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo')
})

const ticks = (): HTMLButtonElement[] =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('[data-group-rail-tick]'))

function previewOf(tick: HTMLButtonElement): string {
  fireEvent.pointerEnter(tick, { pointerType: 'mouse' })
  return document.querySelector('[data-group-rail-preview]')?.textContent ?? ''
}

const CHATS = [
  {
    name: 'People 1:1 chat',
    Chat: PeopleChat,
    scroller: '[data-native-chat-scroll]',
    rail: 'Chat messages',
    trigger: 'Browse messages',
    filter: 'Filter messages'
  },
  {
    name: 'Group chat',
    Chat: GroupChat,
    scroller: '[data-group-chat-scroll]',
    rail: 'Group messages',
    trigger: 'Browse group messages',
    filter: 'Filter group messages'
  }
]

describe.each(CHATS)('$name message rail', ({ Chat, scroller, rail, trigger, filter }) => {
  function mount(messages: readonly MessageView[] = MESSAGES): HTMLElement {
    render(
      <TooltipProvider>
        <Chat messages={messages} />
      </TooltipProvider>
    )
    return document.querySelector<HTMLElement>(scroller)!
  }

  it('draws one tick per message beside the scroller and keeps its gutter clear', () => {
    const box = mount()
    const toolbar = screen.getByRole('toolbar', { name: rail })
    expect(ticks().map((tick) => tick.dataset.groupRailTick)).toEqual(
      [MESSAGES[0], MESSAGES[1], MESSAGES[3], MESSAGES[5]].map((entry) => entry?.clientId)
    )
    expect(box.contains(toolbar)).toBe(false)
    expect(toolbar.parentElement?.className).toMatch(/\brelative\b/)
    expect(box.firstElementChild?.className).toMatch(/\bpx-11\b/)
  })

  it('previews the sender with their text, the bot reply, and names for media', () => {
    mount()
    const [peer, own, voice, file] = ticks()
    expect(previewOf(peer!)).toBe(`${PEER.name}Can you check the rollout?`)
    expect(previewOf(own!)).toBe('You@Reviewer@Reviewer is the build green?All checks passed.')
    expect(previewOf(voice!)).toBe(`${PEER.name}Voice message`)
    expect(previewOf(file!)).toBe(`${PEER.name}rollout-plan.pdf`)
  })

  it('scrolls to the exact message a tick stands for', () => {
    const box = mount()
    scrollTo.mockReset()
    const target = MESSAGES[3]!.clientId
    const row = document.querySelector(`[data-native-chat-message-id="${target}"]`)!
    fireEvent.click(ticks()[2]!)
    expect(scrollTo).toHaveBeenCalledTimes(1)
    expect(scrollTo.mock.contexts[0]).toBe(box)
    // Fourth row, less the 24px kept above it.
    expect(scrollTo.mock.calls[0]?.[0]).toMatchObject({ top: box.scrollTop + 3 * ROW - 24 })
    expect(row.getAttribute('data-group-rail-flash')).toBe('true')
    expect(ticks()[2]!.getAttribute('aria-current')).toBe('true')
  })

  it('opens a focused search whose pick jumps to the message', () => {
    mount()
    fireEvent.click(screen.getByRole('button', { name: trigger }))
    const field = screen.getByRole('combobox', { name: filter })
    expect(document.activeElement).toBe(field)
    fireEvent.change(field, { target: { value: 'rollout-plan' } })
    const options = document.querySelectorAll('[data-group-rail-panel-item]')
    expect(Array.from(options, (option) => option.textContent)).toEqual([
      expect.stringContaining('rollout-plan.pdf')
    ])
    scrollTo.mockReset()
    fireEvent.click(options[0]!)
    expect(scrollTo).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[data-group-rail-panel]')).toBeNull()
  })

  it('stays hidden with fewer than three messages or nothing to scroll', () => {
    mount(MESSAGES.slice(0, 1))
    expect(ticks()).toHaveLength(0)
    cleanup()
    content = VIEWPORT
    mount()
    expect(ticks()).toHaveLength(0)
  })

  it('reaches messages in a windowed transcript that have no row in the DOM', () => {
    const long = Array.from({ length: 200 }, (_, index) => message(index + 1))
    mount(long)
    expect(document.querySelector('[data-virtualized-transcript]')).not.toBeNull()
    expect(ticks()).toHaveLength(20)
    expect(ticks()[0]!.dataset.groupRailTick).toBe(long[0]!.clientId)
    fireEvent.click(ticks()[0]!)
    expect(ticks()[0]!.getAttribute('aria-current')).toBe('true')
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
  const mount = (delegations: readonly DelegationView[]): void => {
    render(
      <TooltipProvider>
        <PeopleChat messages={[...MESSAGES, origin]} delegations={delegations} />
      </TooltipProvider>
    )
  }

  it('jumps to the delegation card and previews its subject', () => {
    mount([delegation])
    const tick = ticks().at(-1)!
    expect(tick.dataset.groupRailTick).toBe(origin.clientId)
    expect(previewOf(tick)).toContain('Verify release artifacts')
    fireEvent.click(tick)
    expect(
      document
        .querySelector(`[data-group-rail-anchor="${origin.clientId}"]`)
        ?.getAttribute('data-group-rail-flash')
    ).toBe('true')
  })

  it('gives a delegation a bot opened its own stop instead of reading it as a reply', () => {
    render(
      <TooltipProvider>
        <PeopleChat
          messages={[
            ...MESSAGES,
            { ...origin, senderKind: 'bot', senderBotId: BOT_ID, body: 'Handing this over' }
          ]}
          delegations={[{ ...delegation, fromKind: 'bot', fromAccountId: ME, fromBotId: BOT_ID }]}
        />
      </TooltipProvider>
    )
    expect(ticks()).toHaveLength(5)
    expect(ticks().at(-1)!.dataset.groupRailTick).toBe(origin.clientId)
    expect(previewOf(ticks().at(-1)!)).toContain('Verify release artifacts')
  })

  it('gives no stop to a delegation that has no card to show', () => {
    mount([])
    expect(ticks().map((tick) => tick.dataset.groupRailTick)).not.toContain(origin.clientId)
  })
})
