// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type { BotDirectoryBlock } from '../../../../shared/conversations/bot-host-wire'
import { BotSchema, type Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type ActiveAgentRunView,
  type BotId,
  type DirectConversationView,
  type EndedAgentRunView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { ContactChatEmptyState } from './ContactChatEmptyState'
import ContactChatPage from './ContactChatPage'
import type { ContactView } from './people-view-model'

const ME_ID = AccountIdSchema.parse('acct_self')
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const BOT_ID = BotIdSchema.parse('bot_research')

const BASE_CONTACT: ContactView = {
  id: AccountIdSchema.parse('acct_riya'),
  name: 'Riya Patel',
  handle: '@riya',
  face: { kind: 'generated', seed: 'seed-riya' },
  presence: { kind: 'online' },
  agentsAllowed: true
}

const FIXED_STARTED_AT = 1_765_216_800_000

function makeLocalBot(id: string, name: string): Bot {
  return BotSchema.parse({
    id,
    hostId: LOCAL_EXECUTION_HOST_ID,
    name,
    avatar: null,
    agent: 'claude',
    folder: id,
    folderWorkspaceId: 'fw-1',
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    createdAt: FIXED_STARTED_AT,
    updatedAt: FIXED_STARTED_AT
  })
}

const mockDirectChatState: {
  conversation: DirectConversationView | null
  messages: MessageView[]
  reachable: boolean
  registeredLocalBotIds: readonly BotId[]
  botDirectoryOff: boolean
  botDirectoryBlock: BotDirectoryBlock | null
  loadingInitial: boolean
  loadingEarlier: boolean
  hasMore: boolean
  error: string | null
  send: ReturnType<typeof vi.fn>
  inviteOwnBot: ReturnType<typeof vi.fn>
  retry: ReturnType<typeof vi.fn>
  discard: ReturnType<typeof vi.fn>
  loadEarlier: ReturnType<typeof vi.fn>
} = {
  conversation: null,
  messages: [],
  reachable: true,
  registeredLocalBotIds: [],
  botDirectoryOff: false,
  botDirectoryBlock: null,
  loadingInitial: false,
  loadingEarlier: false,
  hasMore: false,
  error: null,
  send: vi.fn(async () => true),
  inviteOwnBot: vi.fn(async () => true),
  retry: vi.fn(),
  discard: vi.fn(),
  loadEarlier: vi.fn()
}

const mockActiveRuns: { value: ActiveAgentRunView[] } = {
  value: []
}
const mockEndedRuns: { value: EndedAgentRunView[] } = {
  value: []
}

vi.mock('./use-people', () => ({
  usePeople: () => ({
    snapshot: {
      kind: 'ready' as const,
      accountId: ME_ID,
      contacts: [BASE_CONTACT],
      incoming: [],
      outgoing: [],
      blocked: [],
      selfProfile: null
    }
  })
}))

const directChatListeners = new Set<() => void>()
let directChatVersion = 0
function notifyDirectChatChange(): void {
  directChatVersion += 1
  directChatListeners.forEach((fn) => fn())
}

vi.mock('./use-direct-chat', () => ({
  useDirectChat: () => {
    useSyncExternalStore(
      (listener) => {
        directChatListeners.add(listener)
        return () => directChatListeners.delete(listener)
      },
      () => directChatVersion
    )
    return { ...mockDirectChatState }
  }
}))

vi.mock('./use-chat-agent-runs', () => ({
  useChatAgentRuns: () => mockActiveRuns.value,
  useChatEndedAgentRuns: () => mockEndedRuns.value
}))

vi.mock('../conversations/use-conversation-delegations', () => ({
  useConversationDelegations: () => []
}))

vi.mock('./private-mode/use-private-mode-chat', () => ({
  usePrivateModeChat: () => ({
    enabled: false,
    peerPrivateActive: false,
    switchToPrivate: vi.fn(),
    headerProps: {},
    paneProps: {}
  })
}))

const mockOwnBots: { value: Bot[] } = { value: [] }

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => mockOwnBots.value,
  readBotAvatarImage: vi.fn(async () => null)
}))

afterEach(() => {
  cleanup()
  mockDirectChatState.conversation = null
  mockDirectChatState.messages = []
  mockDirectChatState.registeredLocalBotIds = []
  mockDirectChatState.send.mockClear()
  mockActiveRuns.value = []
  mockEndedRuns.value = []
  mockOwnBots.value = []
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('ContactChatEmptyState', () => {
  it('renders avatar, display name, handle, friendship date, and bio instead of Start a new chat', () => {
    const connectedAt = Date.UTC(2026, 10, 14, 12, 0, 0)
    const expectedDate = new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    }).format(new Date(connectedAt))

    act(() => {
      useAppStore.setState({ activeView: 'contact-chat' })
    })

    const { container } = render(
      <TooltipProvider>
        <ContactChatEmptyState
          person={{
            ...BASE_CONTACT,
            connectedAt,
            description: 'Staff engineer working on agent runtimes.'
          }}
        />
      </TooltipProvider>
    )

    expect(screen.queryByText('Start a new chat')).toBeNull()
    expect(screen.getByText('Riya Patel')).toBeTruthy()
    expect(screen.getByText('@riya')).toBeTruthy()
    expect(screen.getByText(`Friends since ${expectedDate}`)).toBeTruthy()
    expect(screen.getByText('Staff engineer working on agent runtimes.')).toBeTruthy()
    expect(container.querySelector('img')?.getAttribute('src')).toContain('data:image/svg+xml')
  })

  it('falls back to Connected on Knotport when no friendship timestamp is available', () => {
    render(
      <TooltipProvider>
        <ContactChatEmptyState person={BASE_CONTACT} />
      </TooltipProvider>
    )

    expect(screen.queryByText('Start a new chat')).toBeNull()
    expect(screen.getByText('Riya Patel')).toBeTruthy()
    expect(screen.getByText('@riya')).toBeTruthy()
    expect(screen.getByText('Connected on Knotport')).toBeTruthy()
  })
})

describe('ContactChatPage live bot progress and notices', () => {
  it('renders NativeChatWorkingStatus with stepLabel, clean system notices, and markdown bot replies', () => {
    mockDirectChatState.conversation = {
      id: CONV_ID,
      peerAccountId: BASE_CONTACT.id,
      peerActive: true,
      botMembers: [
        {
          kind: 'bot',
          botId: BOT_ID,
          ownerAccountId: ME_ID,
          invitedByAccountId: ME_ID,
          displayName: 'Research Bot',
          avatarDescriptor: {
            source: 'generated',
            style: 'bottts',
            seed: 'research',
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
          joinedAt: '2026-12-08T18:00:00.000Z',
          leftAt: null
        }
      ],
      latestSequence: 3,
      deliveredSequence: 3,
      readSequence: 3,
      peerDeliveredSequence: 3,
      peerReadSequence: 3,
      readOutboxSequence: 3,
      unreadCount: 0,
      lastMessage: null,
      updatedAt: '2026-12-08T18:05:00.000Z'
    }
    mockDirectChatState.messages = [
      {
        clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeef1'),
        serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeef2'),
        conversationId: CONV_ID,
        serverSeq: 1,
        senderId: ME_ID,
        senderKind: 'system',
        kind: 'event',
        body: 'Invited bot Research Bot',
        createdAt: '2026-12-08T18:00:00.000Z',
        state: 'sent',
        failureReason: null
      },
      {
        clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeef3'),
        serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeef4'),
        conversationId: CONV_ID,
        serverSeq: 2,
        senderId: ME_ID,
        senderKind: 'bot',
        senderBotId: BOT_ID,
        kind: 'bot_reply',
        body: 'Found **3 items** in `README.md`.',
        createdAt: '2026-12-08T18:01:00.000Z',
        state: 'sent',
        failureReason: null
      }
    ]
    mockActiveRuns.value = [
      {
        runId: '0193a610-3300-7000-8001-112233445566',
        conversationId: CONV_ID,
        botId: BOT_ID,
        ownerAccountId: ME_ID,
        state: 'working',
        startedAt: FIXED_STARTED_AT,
        stepLabel: 'Reading files'
      }
    ]

    act(() => {
      useAppStore.setState({
        activeView: 'contact-chat',
        activeContactChat: { accountId: ME_ID, personId: BASE_CONTACT.id }
      })
    })

    const { container } = render(
      <TooltipProvider>
        <ContactChatPage />
      </TooltipProvider>
    )

    // System notice renders centered with inline Bot avatar and NOT as an outgoing user bubble
    const notice = container.querySelector('[data-contact-system-notice]')
    expect(notice?.textContent).toContain('You')
    expect(notice?.textContent).toContain('invited')
    expect(notice?.textContent).toContain('Research Bot')
    expect(notice?.querySelector('img')?.getAttribute('src')).toContain('data:image/svg+xml')
    expect(container.querySelector('[data-message-author="me"]')).toBeNull()

    // Bot reply renders with real Bot avatar, owner badge, and markdown formatting
    const botReply = container.querySelector('[data-native-chat-message-author="agent"]')
    expect(botReply).toBeTruthy()
    expect(botReply?.querySelector('img')?.getAttribute('src')).toContain('data:image/svg+xml')
    expect(botReply?.textContent).toContain('Research Bot')
    expect(botReply?.textContent).toContain('Owner · You')
    expect(botReply?.querySelector('strong')?.textContent).toBe('3 items')
    expect(botReply?.querySelector('code')?.textContent).toBe('README.md')

    // Live working indicator renders real Bot avatar, elapsed clock, and stepLabel
    const progress = container.querySelector(`[data-agent-run-progress="${BOT_ID}"]`)
    expect(progress).toBeTruthy()
    expect(progress?.querySelector('img')?.getAttribute('src')).toContain('data:image/svg+xml')
    expect(progress?.textContent).toContain('Working for')
    expect(progress?.textContent).toContain('Reading files')
  })

  it('renders peer invite notice, peer @Bot picker with real avatar when mentionableBy=members, and hides it when mentionableBy=owner', () => {
    const peerBotId = BotIdSchema.parse('9390b5c9-29f5-4281-8d51-7ce5a1c66f1b')
    mockOwnBots.value = [makeLocalBot('own-bot-1', 'Ask me anything')]
    mockDirectChatState.registeredLocalBotIds = [BotIdSchema.parse('own-bot-1')]
    const makeConv = (mentionableBy: 'members' | 'owner'): DirectConversationView => ({
      id: CONV_ID,
      peerAccountId: BASE_CONTACT.id,
      peerActive: true,
      botMembers: [
        {
          kind: 'bot',
          botId: peerBotId,
          ownerAccountId: BASE_CONTACT.id,
          invitedByAccountId: BASE_CONTACT.id,
          displayName: 'nextknotport',
          avatarDescriptor: {
            source: 'generated',
            style: 'gaze-3d',
            seed: peerBotId,
            rendererVersion: 'gaze-3d-v1',
            uploadedAsset: null,
            version: 1
          },
          agentKind: 'antigravity',
          accessScope: 'participant_conversations',
          mentionableBy,
          speakingMode: 'conversation',
          membershipState: 'active',
          hostOnline: true,
          joinedAt: '2026-12-08T18:00:00.000Z',
          leftAt: null
        }
      ],
      latestSequence: 2,
      deliveredSequence: 2,
      readSequence: 2,
      peerDeliveredSequence: 2,
      peerReadSequence: 2,
      readOutboxSequence: 2,
      unreadCount: 0,
      lastMessage: null,
      updatedAt: '2026-12-08T18:05:00.000Z'
    })

    mockDirectChatState.conversation = makeConv('members')
    mockDirectChatState.messages = [
      {
        clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeef5'),
        serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeef6'),
        conversationId: CONV_ID,
        serverSeq: 1,
        senderId: BASE_CONTACT.id,
        senderKind: 'system',
        kind: 'event',
        body: 'Invited bot nextknotport',
        metadata: {
          event: 'bot_invited',
          bot_id: peerBotId,
          display_name: 'nextknotport',
          actor_account_id: BASE_CONTACT.id
        },
        createdAt: '2026-12-08T18:00:00.000Z',
        state: 'sent',
        failureReason: null
      }
    ]
    mockActiveRuns.value = [
      {
        runId: '0193a610-3300-7000-8001-112233445577',
        conversationId: CONV_ID,
        botId: peerBotId,
        ownerAccountId: BASE_CONTACT.id,
        state: 'working',
        startedAt: FIXED_STARTED_AT,
        stepLabel: 'Working'
      }
    ]

    act(() => {
      useAppStore.setState({
        activeView: 'contact-chat',
        activeContactChat: { accountId: ME_ID, personId: BASE_CONTACT.id }
      })
    })

    const { container } = render(
      <TooltipProvider>
        <ContactChatPage />
      </TooltipProvider>
    )

    // Invite notice on peer side renders "<Inviter> invited [Bot Avatar] <Bot Name>"
    const notice = container.querySelector('[data-contact-system-notice]')
    expect(notice?.textContent).toContain('Riya Patel')
    expect(notice?.textContent).toContain('invited')
    expect(notice?.textContent).toContain('nextknotport')
    expect(notice?.querySelector('img')?.getAttribute('src')).toContain('data:image/svg+xml')

    // Live working row renders real Gaze 3D avatar and identical header + badge as final Bot reply
    const progress = container.querySelector(`[data-agent-run-progress="${peerBotId}"]`)
    expect(progress?.querySelector('img')?.getAttribute('src')).toContain('data:image/svg+xml')
    expect(progress?.textContent).toContain('nextknotport')
    expect(progress?.textContent).toContain('Owner · Riya Patel')

    // Clicking composer @ button opens picker containing BOTH peer's allowed bot and own bot
    const mentionBtn = screen.getByRole('button', { name: 'Mention' })
    fireEvent.click(mentionBtn)

    const picker = screen.getByTestId('direct-chat-bot-mention-picker')
    const peerOption = picker.querySelector(`[data-direct-bot-option="${peerBotId}"]`)
    expect(peerOption).toBeTruthy()
    expect(peerOption?.textContent).toContain('@nextknotport')
    expect(peerOption?.textContent).toContain('Owner · Riya Patel')
    expect(peerOption?.querySelector('img')?.getAttribute('src')).toContain('data:image/svg+xml')
    expect(picker.querySelector('[data-direct-bot-option="own-bot-1"]')).toBeTruthy()

    // Switching mentionableBy back to 'owner' immediately hides the peer's bot from the picker
    act(() => {
      mockDirectChatState.conversation = makeConv('owner')
      notifyDirectChatChange()
    })
    const updatedPicker = screen.getByTestId('direct-chat-bot-mention-picker')
    expect(updatedPicker.querySelector(`[data-direct-bot-option="${peerBotId}"]`)).toBeNull()
    expect(updatedPicker.querySelector('[data-direct-bot-option="own-bot-1"]')).toBeTruthy()
  })

  it('defers first-time bot invite until message send so timeline order is User @Bot -> Invited notice -> Bot Working/Reply', async () => {
    const ownBotId = BotIdSchema.parse('own-bot-seq-1')
    mockOwnBots.value = [makeLocalBot(ownBotId, 'Ask me anything')]
    mockDirectChatState.registeredLocalBotIds = [ownBotId]
    mockDirectChatState.conversation = {
      id: CONV_ID,
      peerAccountId: BASE_CONTACT.id,
      peerActive: true,
      botMembers: [],
      latestSequence: 1,
      deliveredSequence: 1,
      readSequence: 1,
      peerDeliveredSequence: 1,
      peerReadSequence: 1,
      readOutboxSequence: 1,
      unreadCount: 0,
      lastMessage: null,
      updatedAt: '2026-12-08T18:05:00.000Z'
    }

    mockDirectChatState.inviteOwnBot = vi.fn(async () => true)
    mockDirectChatState.send = vi.fn(async () => true)

    act(() => {
      useAppStore.setState({
        activeView: 'contact-chat',
        activeContactChat: { accountId: ME_ID, personId: BASE_CONTACT.id }
      })
    })

    const { container } = render(
      <TooltipProvider>
        <ContactChatPage />
      </TooltipProvider>
    )

    // Pick the uninvited own bot from the @ picker -> opens first-bring permission prompt
    fireEvent.click(screen.getByRole('button', { name: 'Mention' }))
    const optionEl = screen
      .getByTestId('direct-chat-bot-mention-picker')
      .querySelector(`[data-direct-bot-option="${ownBotId}"]`)
    expect(optionEl).toBeTruthy()
    if (optionEl) {
      fireEvent.click(optionEl)
    }

    // Clicking Allow records permission without prematurely posting an invite notice before send
    const allowBtn = container.querySelector('[data-bot-permission-choice="members"]')
    expect(allowBtn).toBeTruthy()
    if (allowBtn) {
      fireEvent.click(allowBtn)
    }
    expect(mockDirectChatState.inviteOwnBot).not.toHaveBeenCalled()

    // Submitting sends the user's @Bot message with auto_invite_permissions metadata so server
    // atomically assigns seq N (user message) -> seq N+1 (invited notice) -> agent_run (seq N+2)
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    expect(mockDirectChatState.send).toHaveBeenCalledTimes(1)
    expect(mockDirectChatState.send).toHaveBeenCalledWith(
      expect.stringContaining('@Ask me anything'),
      [{ kind: 'bot', botId: ownBotId, label: 'Ask me anything' }],
      { auto_invite_permissions: { [ownBotId]: 'members' } }
    )

    // Simulate server state settling in chronological order: User @Bot -> Invited notice -> Working
    act(() => {
      mockDirectChatState.messages = [
        {
          clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeea1'),
          serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeea2'),
          conversationId: CONV_ID,
          serverSeq: 10,
          senderId: ME_ID,
          senderKind: 'person',
          kind: 'text',
          body: '@Ask me anything hi',
          createdAt: '2026-12-08T18:05:00.000Z',
          state: 'sent',
          failureReason: null
        },
        {
          clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeea3'),
          serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeea4'),
          conversationId: CONV_ID,
          serverSeq: 11,
          senderId: ME_ID,
          senderKind: 'system',
          kind: 'event',
          body: 'Invited bot Ask me anything',
          metadata: {
            event: 'bot_invited',
            bot_id: ownBotId,
            display_name: 'Ask me anything',
            actor_account_id: ME_ID
          },
          createdAt: '2026-12-08T18:05:00.001Z',
          state: 'sent',
          failureReason: null
        }
      ]
      mockActiveRuns.value = [
        {
          runId: '0193a610-3300-7000-8001-112233445588',
          conversationId: CONV_ID,
          botId: ownBotId,
          ownerAccountId: ME_ID,
          state: 'working',
          startedAt: FIXED_STARTED_AT,
          stepLabel: 'Working'
        }
      ]
      notifyDirectChatChange()
    })

    const userBubble = container.querySelector('[data-message-author="me"]')
    const inviteNotice = container.querySelector('[data-contact-system-notice]')
    const workingRow = container.querySelector(`[data-agent-run-progress="${ownBotId}"]`)
    expect(userBubble).toBeTruthy()
    expect(inviteNotice).toBeTruthy()
    expect(workingRow).toBeTruthy()
    // Strict DOM order: User @Bot message -> Invited notice -> Bot Working indicator
    expect(
      Boolean(
        userBubble &&
        inviteNotice &&
        userBubble.compareDocumentPosition(inviteNotice) & Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true)
    expect(
      Boolean(
        inviteNotice &&
        workingRow &&
        inviteNotice.compareDocumentPosition(workingRow) & Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true)
  })

  function makeDirectConversationWithBot(
    displayName: string,
    seed: string,
    seq: number
  ): DirectConversationView {
    return {
      id: CONV_ID,
      peerAccountId: BASE_CONTACT.id,
      peerActive: true,
      botMembers: [
        {
          kind: 'bot',
          botId: BOT_ID,
          ownerAccountId: ME_ID,
          invitedByAccountId: ME_ID,
          displayName,
          avatarDescriptor: {
            source: 'generated',
            style: 'gaze-3d',
            seed,
            rendererVersion: 'gaze-3d-v1',
            uploadedAsset: null,
            version: 1
          },
          agentKind: 'claude',
          accessScope: 'participant_conversations',
          mentionableBy: 'members',
          speakingMode: 'when_mentioned',
          membershipState: 'active',
          hostOnline: true,
          joinedAt: '2026-12-08T18:00:00.000Z',
          leftAt: null
        }
      ],
      latestSequence: seq,
      deliveredSequence: seq,
      readSequence: seq,
      peerDeliveredSequence: seq,
      peerReadSequence: seq,
      readOutboxSequence: seq,
      unreadCount: 0,
      lastMessage: null,
      updatedAt: '2026-12-08T18:05:00.000Z'
    }
  }

  it('transitions atomically from Working to Bot reply with aligned header geometry and compact 13px typography', () => {
    const triggerServerId = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0010')
    mockDirectChatState.conversation = makeDirectConversationWithBot(
      'Research Bot',
      'research-atomic',
      1
    )
    const triggerMsg: MessageView = {
      clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0011'),
      serverId: triggerServerId,
      conversationId: CONV_ID,
      serverSeq: 1,
      senderId: ME_ID,
      senderKind: 'person',
      kind: 'text',
      body: '@Research Bot summarize',
      createdAt: '2026-12-08T18:01:00.000Z',
      state: 'sent',
      failureReason: null
    }
    const botReplyMsg: MessageView = {
      clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0012'),
      serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0013'),
      conversationId: CONV_ID,
      serverSeq: 2,
      senderId: ME_ID,
      senderKind: 'bot',
      senderBotId: BOT_ID,
      kind: 'bot_reply',
      body: 'Summary ready.',
      metadata: { answers_message_id: triggerServerId },
      createdAt: '2026-12-08T18:01:05.000Z',
      state: 'sent',
      failureReason: null
    }

    mockDirectChatState.messages = [triggerMsg]
    mockActiveRuns.value = [
      {
        runId: '0193a610-3300-7000-8001-112233445599',
        conversationId: CONV_ID,
        botId: BOT_ID,
        ownerAccountId: ME_ID,
        state: 'working',
        startedAt: FIXED_STARTED_AT,
        stepLabel: 'Working',
        triggerMessageId: triggerServerId
      }
    ]

    act(() => {
      useAppStore.setState({
        activeView: 'contact-chat',
        activeContactChat: { accountId: ME_ID, personId: BASE_CONTACT.id }
      })
    })

    const { container } = render(
      <TooltipProvider>
        <ContactChatPage />
      </TooltipProvider>
    )

    const workingRow = container.querySelector<HTMLElement>(`[data-agent-run-progress="${BOT_ID}"]`)
    expect(workingRow).not.toBeNull()
    expect(workingRow?.className).toContain('flex items-start gap-2.5')
    const workingAvatarSlot = workingRow?.firstElementChild as HTMLElement | null
    expect(workingAvatarSlot?.className).toContain('w-6 shrink-0 pt-0.5')

    // Case 1: agent_run.completed clears activeRuns BEFORE history refetch lands -> no 0-row collapse gap.
    act(() => {
      mockActiveRuns.value = []
      notifyDirectChatChange()
    })
    expect(container.querySelector(`[data-agent-run-progress="${BOT_ID}"]`)).not.toBeNull()
    expect(container.querySelector('[data-native-chat-message-author="agent"]')).toBeNull()

    // Reply arrives -> Working row hides on the exact same render frame (no duplicate).
    act(() => {
      mockDirectChatState.messages = [triggerMsg, botReplyMsg]
      notifyDirectChatChange()
    })
    expect(container.querySelector(`[data-agent-run-progress="${BOT_ID}"]`)).toBeNull()
    const replyRow = container.querySelector<HTMLElement>(
      '[data-native-chat-message-author="agent"]'
    )
    expect(replyRow).not.toBeNull()
    expect(replyRow?.className).toContain('flex items-start gap-2.5')
    expect((replyRow?.firstElementChild as HTMLElement | null)?.className).toContain(
      'w-6 shrink-0 pt-0.5'
    )

    // Scalable chat typography on bot Markdown body & user message bubble (13px at default).
    const mdBody = replyRow?.querySelector<HTMLElement>('[data-bot-markdown-body]')
    expect(mdBody?.className).toContain('text-sm')
    const ownBubble = container.querySelector<HTMLElement>(
      '[data-message-author="me"] [data-chat-bubble]'
    )
    expect(ownBubble?.className).toContain('text-sm')
  })

  it('keeps Working mounted through first-time bot_invited notice and agent_run.completed until the real Bot reply lands', () => {
    const triggerServerId = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0110')
    const replyServerId = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0114')
    const runId = '0193a610-3300-7000-8001-1122334455aa'
    mockDirectChatState.conversation = makeDirectConversationWithBot(
      'Workspace cleanup',
      'workspace-cleanup-seed',
      2
    )
    const triggerMsg: MessageView = {
      clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0111'),
      serverId: triggerServerId,
      conversationId: CONV_ID,
      serverSeq: 1,
      senderId: ME_ID,
      senderKind: 'person',
      kind: 'text',
      body: '@Workspace cleanup hi',
      createdAt: '2026-12-08T18:01:00.000Z',
      state: 'sent',
      failureReason: null
    }
    const inviteNotice: MessageView = {
      clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0112'),
      serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0113'),
      conversationId: CONV_ID,
      serverSeq: 2,
      senderId: ME_ID,
      senderKind: 'system',
      senderBotId: BOT_ID,
      kind: 'event',
      body: 'Invited bot Workspace cleanup',
      metadata: {
        event: 'bot_invited',
        bot_id: BOT_ID,
        display_name: 'Workspace cleanup',
        actor_account_id: ME_ID
      },
      createdAt: '2026-12-08T18:01:01.000Z',
      state: 'sent',
      failureReason: null
    }
    const realBotReply: MessageView = {
      clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0115'),
      serverId: replyServerId,
      conversationId: CONV_ID,
      serverSeq: 3,
      senderId: ME_ID,
      senderKind: 'bot',
      senderBotId: BOT_ID,
      kind: 'bot_reply',
      body: 'Hi! Here is your workspace status.',
      metadata: { answers_message_id: triggerServerId },
      createdAt: '2026-12-08T18:01:06.000Z',
      state: 'sent',
      failureReason: null
    }

    mockDirectChatState.messages = [triggerMsg]
    mockActiveRuns.value = [
      {
        runId,
        conversationId: CONV_ID,
        botId: BOT_ID,
        ownerAccountId: ME_ID,
        state: 'working',
        startedAt: FIXED_STARTED_AT,
        stepLabel: 'Working',
        triggerMessageId: triggerServerId
      }
    ]
    act(() => {
      useAppStore.setState({
        activeView: 'contact-chat',
        activeContactChat: { accountId: ME_ID, personId: BASE_CONTACT.id }
      })
    })
    const { container } = render(
      <TooltipProvider>
        <ContactChatPage />
      </TooltipProvider>
    )
    expect(container.querySelector(`[data-agent-run-progress="${BOT_ID}"]`)).not.toBeNull()

    // First-time bot_invited notice arrives between @Bot message and Bot reply.
    act(() => {
      mockDirectChatState.messages = [triggerMsg, inviteNotice]
      notifyDirectChatChange()
    })
    expect(container.querySelector('[data-contact-system-notice]')).not.toBeNull()
    expect(container.querySelector(`[data-agent-run-progress="${BOT_ID}"]`)).not.toBeNull()

    // agent_run.completed clears activeRuns while history refetch is still in flight.
    act(() => {
      mockActiveRuns.value = []
      mockEndedRuns.value = [
        {
          runId,
          botId: BOT_ID,
          outcome: 'completed',
          replyMessageId: replyServerId,
          triggerMessageId: triggerServerId
        }
      ]
      notifyDirectChatChange()
    })
    expect(container.querySelector(`[data-agent-run-progress="${BOT_ID}"]`)).not.toBeNull()
    expect(container.querySelector('[data-native-chat-message-author="agent"]')).toBeNull()

    // Real Bot reply enters messages -> Working swaps out on the exact same render frame.
    act(() => {
      mockDirectChatState.messages = [triggerMsg, inviteNotice, realBotReply]
      notifyDirectChatChange()
    })
    expect(container.querySelector(`[data-agent-run-progress="${BOT_ID}"]`)).toBeNull()
    expect(
      container.querySelector('[data-native-chat-message-author="agent"]')?.textContent
    ).toContain('Hi! Here is your workspace status.')
  })
})
