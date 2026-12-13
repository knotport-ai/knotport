// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { BotSchema, type Bot } from '../../../../shared/bot-types'
import {
  BotIdSchema,
  ConversationIdSchema,
  type DirectConversationView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import ContactChatPage from './ContactChatPage'
import type { ContactView } from './people-view-model'
import { resetSharedBotPendingApprovalsStoreForTest } from './use-shared-bot-pending-approvals'

const ME_ID = AccountIdSchema.parse('acct_self')
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const BOT_ID = BotIdSchema.parse('bot_research')
const FIXED_TIME = 1_765_216_800_000

const BASE_CONTACT: ContactView = {
  id: AccountIdSchema.parse('acct_riya'),
  name: 'Riya Patel',
  handle: '@riya',
  face: { kind: 'generated', seed: 'seed-riya' },
  presence: { kind: 'online' },
  agentsAllowed: true
}

const LOCAL_BOT: Bot = BotSchema.parse({
  id: BOT_ID,
  hostId: LOCAL_EXECUTION_HOST_ID,
  name: 'Research Bot',
  avatar: null,
  agent: 'claude',
  folder: 'research',
  folderWorkspaceId: 'fw-1',
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  createdAt: FIXED_TIME,
  updatedAt: FIXED_TIME
})

const mockConversation: DirectConversationView = {
  id: CONV_ID,
  peerAccountId: BASE_CONTACT.id,
  peerActive: true,
  latestSequence: 1,
  deliveredSequence: 1,
  readSequence: 1,
  peerDeliveredSequence: 1,
  peerReadSequence: 1,
  readOutboxSequence: 1,
  unreadCount: 0,
  lastMessage: null,
  updatedAt: '2026-12-08T18:01:00.000Z',
  botMembers: []
}

const EMPTY_MESSAGES: never[] = []
const EMPTY_RUNS: never[] = []
const EMPTY_DELEGATIONS: never[] = []
const OWN_BOTS: Bot[] = [LOCAL_BOT]
const MOCK_PEOPLE_SNAPSHOT = {
  kind: 'ready' as const,
  accountId: ME_ID,
  contacts: [BASE_CONTACT],
  incoming: [],
  outgoing: [],
  blocked: [],
  selfProfile: null
}
const MOCK_DIRECT_CHAT = {
  conversation: mockConversation,
  messages: EMPTY_MESSAGES,
  reachable: true,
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
const MOCK_PRIVATE_MODE = {
  enabled: false,
  peerPrivateActive: false,
  switchToPrivate: vi.fn(),
  headerProps: {
    enabled: false,
    activeTransport: 'offline_queued',
    trustState: 'UNPINNED',
    boundDeviceLabel: 'primary',
    onToggle: vi.fn(),
    onOpenSafetyNumber: vi.fn()
  },
  paneProps: {
    peerEndpointId: 'person:acct_riya:primary',
    status: {
      localEndpointId: 'person:acct_self:primary',
      peerEndpointId: 'person:acct_riya:primary',
      activeTransport: 'offline_queued',
      trustState: 'UNPINNED',
      pendingOutboxCount: 0
    },
    safetyDialogOpen: false,
    onSafetyDialogOpenChange: vi.fn(),
    onStatusChange: vi.fn()
  }
}

vi.mock('./use-people', () => ({
  usePeople: () => ({
    snapshot: MOCK_PEOPLE_SNAPSHOT
  })
}))

vi.mock('./use-direct-chat', () => ({
  useDirectChat: () => MOCK_DIRECT_CHAT
}))

vi.mock('./use-chat-agent-runs', () => ({
  useChatAgentRuns: () => EMPTY_RUNS,
  useChatEndedAgentRuns: () => EMPTY_RUNS
}))

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => OWN_BOTS
}))

vi.mock('../conversations/use-conversation-delegations', () => ({
  useConversationDelegations: () => EMPTY_DELEGATIONS
}))

vi.mock('../native-chat/composer/editor/NativeChatPromptEditor', () => ({
  NativeChatPromptEditor: ({ placeholder }: { placeholder?: string }) => (
    <textarea aria-label={placeholder ?? 'Message'} />
  )
}))

vi.mock('./private-mode/use-private-mode-chat', () => ({
  usePrivateModeChat: () => MOCK_PRIVATE_MODE
}))

describe('ContactChatPage inline owner approval', () => {
  afterEach(() => {
    cleanup()
    resetSharedBotPendingApprovalsStoreForTest()
    const api = (window as unknown as { api?: Record<string, unknown> }).api
    if (api) {
      delete api.sharedBotApprovals
    }
  })

  it('displays inline approval card for the owner waiting Bot and clears on approve', async () => {
    resetSharedBotPendingApprovalsStoreForTest()
    const respond = vi.fn(async () => ({ ok: true as const }))
    const api = ((window as unknown as { api?: Record<string, unknown> }).api ??= {})
    api.sharedBotApprovals = {
      list: vi.fn(async () => [
        {
          sessionId: 'bot-group-member-dm-1',
          promptId: 'prompt-dm-1',
          botId: BOT_ID,
          botName: 'Research Bot',
          conversationId: CONV_ID,
          kind: 'approval' as const,
          title: 'Run a command?',
          detail: 'pnpm test --version',
          toolName: 'Bash',
          options: [
            { id: 'allow-once', label: 'Allow', kind: 'allow_once' },
            { id: 'deny-once', label: 'Deny', kind: 'reject_once' }
          ],
          createdAt: FIXED_TIME
        }
      ]),
      respond,
      onChanged: vi.fn(() => () => {})
    }

    act(() => {
      useAppStore.setState({
        activeView: 'contact-chat',
        activeContactChat: { accountId: ME_ID, personId: BASE_CONTACT.id }
      })
    })

    render(
      <TooltipProvider>
        <ContactChatPage />
      </TooltipProvider>
    )

    expect(await screen.findByText('Research Bot needs your approval')).toBeTruthy()
    expect(screen.getByText('pnpm test --version')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
    await act(async () => {
      await Promise.resolve()
    })
    expect(respond).toHaveBeenCalledWith({
      sessionId: 'bot-group-member-dm-1',
      promptId: 'prompt-dm-1',
      optionId: 'allow-once'
    })
    expect(screen.queryByText('Research Bot needs your approval')).toBeNull()
  })

  it('hides approval card for non-owner peers with no local pending approvals', async () => {
    resetSharedBotPendingApprovalsStoreForTest()
    const api = ((window as unknown as { api?: Record<string, unknown> }).api ??= {})
    api.sharedBotApprovals = {
      list: vi.fn(async () => []),
      respond: vi.fn(async () => ({ ok: true as const })),
      onChanged: vi.fn(() => () => {})
    }

    act(() => {
      useAppStore.setState({
        activeView: 'contact-chat',
        activeContactChat: { accountId: ME_ID, personId: BASE_CONTACT.id }
      })
    })

    render(
      <TooltipProvider>
        <ContactChatPage />
      </TooltipProvider>
    )

    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByText(/needs your approval/i)).toBeNull()
  })
})
