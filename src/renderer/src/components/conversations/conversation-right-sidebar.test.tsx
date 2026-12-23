// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type * as BotCatalogModule from '@/lib/bot-catalog'
import type * as BotHostsModule from '@/lib/bot-hosts'
import { useAppStore } from '@/store'
import { clearPersistedConversationAssociatedTabs } from '@/store/slices/ui/conversation-associated-tabs'
import type { Bot } from '../../../../shared/bot-types'
import type { BotItem } from '../../../../shared/bots/bot-items'
import {
  BotIdSchema,
  ConversationIdSchema,
  DelegationIdSchema,
  ServerMessageIdSchema,
  type ActiveAgentRunView,
  type ChatChangedEvent,
  type ChatSnapshot,
  type GroupConversationView
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import { AccountIdSchema, type AccountId } from '../../../../shared/conversations/people'
import { resetChatClientStoreForTest } from '../people/chat-client-store'
import { getVisibleRightSidebarActivityItems } from '../right-sidebar/activity-bar/right-sidebar-activity-visibility'
import { getDefaultRightSidebarActivityItems } from '../right-sidebar/activity-bar/right-sidebar-default-activity-items'
import RightSidebar from '../right-sidebar/RightSidebar'
import { canShowRightSidebarForView } from '../right-sidebar/visibility/right-sidebar-visibility'
import {
  clearConversationNeedsYou,
  publishConversationNeedsYou
} from './conversation-needs-you-store'

const ME_ID = AccountIdSchema.parse('acct_me')
const PEER_ID = AccountIdSchema.parse('acct_riya')
const OTHER_PEER_ID = AccountIdSchema.parse('acct_alex')
const DM_CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334401')
const OTHER_DM_CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const GROUP_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334477')
const BOT_ID = BotIdSchema.parse('bot-nextknotport')

const NEXTKNOTPORT_BOT: Bot = {
  id: BOT_ID,
  name: 'nextknotport',
  hostId: 'local',
  folder: '/tmp/bots/nextknotport',
  folderWorkspaceId: 'fw-nextknotport',
  chatSessionId: 'sess-nextknotport-home',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: false, couldNotFinish: true },
  slack: null,
  linear: null,
  github: null,
  members: [],
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000
} as unknown as Bot

let mockBots: Bot[] = []
let mockGroups: GroupConversationView[] = []
let mockChatSnapshot: ChatSnapshot = { status: 'off' }
let mockDelegations: DelegationView[] = []
let mockTasksJson = '[]'
const mockBotRpc =
  vi.fn<(bot: unknown, method: string, params?: Record<string, unknown>) => Promise<unknown>>()

vi.mock('@/lib/bot-catalog', async (importOriginal) => {
  const actual = await importOriginal<typeof BotCatalogModule>()
  return {
    ...actual,
    useBots: () => mockBots
  }
})

vi.mock('@/lib/bot-hosts', async (importOriginal) => {
  const actual = await importOriginal<typeof BotHostsModule>()
  return {
    ...actual,
    callBotRpc: (bot: unknown, method: string, params?: Record<string, unknown>) =>
      mockBotRpc(bot, method, params)
  }
})

vi.mock('@/lib/bot-host-views', () => ({
  useBotHostOffline: () => false
}))

vi.mock('../people/use-people', () => ({
  usePeople: () => ({
    snapshot: {
      kind: 'ready' as const,
      accountId: ME_ID,
      contacts: [
        {
          id: PEER_ID,
          name: 'Riya Patel',
          remark: 'Private alias',
          handle: '@riya',
          face: { kind: 'generated' as const, seed: 'riya' },
          presence: { kind: 'online' as const },
          agentsAllowed: true
        }
      ],
      incoming: [],
      outgoing: [],
      blocked: [],
      selfProfile: null
    }
  })
}))

vi.mock('../bots/use-unified-groups', () => ({
  useUnifiedGroups: () => ({
    accountId: ME_ID,
    groups: mockGroups
  })
}))

vi.mock('../right-sidebar/file-explorer/panel/FileExplorer', () => ({
  default: ({
    scopedRoot
  }: {
    scopedRoot?: { scopeId: string; rootPath: string; label: string }
  }) => (
    <div
      data-mock-file-explorer=""
      data-scope-id={scopedRoot?.scopeId ?? ''}
      data-root-path={scopedRoot?.rootPath ?? ''}
    >
      {scopedRoot?.label ?? 'Explorer'}
    </div>
  )
}))

function makeReadySnapshot(
  overrides: Partial<Extract<ChatSnapshot, { status: 'ready' }>> = {}
): ChatSnapshot {
  return {
    status: 'ready',
    accountId: ME_ID,
    reachable: true,
    realtimeConnected: true,
    conversationsByPeer: {},
    groups: [],
    revision: 1,
    ...overrides
  }
}

function makeDirectConv(botMembers = [makeInvitedBotMember()]) {
  return {
    id: DM_CONV_ID,
    peerAccountId: PEER_ID,
    peerActive: true,
    botMembers,
    latestSequence: 1,
    deliveredSequence: 1,
    readSequence: 1,
    peerDeliveredSequence: 1,
    peerReadSequence: 1,
    readOutboxSequence: 1,
    unreadCount: 0,
    lastMessage: null,
    updatedAt: '2026-12-08T00:00:00.000Z'
  }
}

function makeGroup(botMembers: GroupConversationView['botMembers'] = []): GroupConversationView {
  return {
    id: GROUP_ID,
    kind: 'group',
    title: 'Product Sync',
    groupAvatarAsset: null,
    origin: 'native',
    syncState: 'synced',
    folderWorkspaceId: null,
    speakingMode: 'when_mentioned',
    closedAt: null,
    closedByAccountId: null,
    members: [
      {
        kind: 'person',
        accountId: ME_ID,
        displayName: 'Me',
        avatarUrl: null,
        role: 'owner',
        membershipState: 'active',
        lastDeliveredSequence: 0,
        lastReadSequence: 0,
        joinedAt: '2026-12-08T00:00:00.000Z',
        leftAt: null
      }
    ],
    botMembers,
    latestSequence: 0,
    deliveredSequence: 0,
    readSequence: 0,
    unreadCount: 0,
    needsYouCount: 0,
    lastMessage: null,
    sidebarOrder: null,
    updatedAt: '2026-12-08T00:00:00.000Z'
  }
}

function makeInvitedBotMember(): GroupConversationView['botMembers'][number] {
  return {
    kind: 'bot',
    botId: BOT_ID,
    ownerAccountId: ME_ID,
    invitedByAccountId: ME_ID,
    displayName: 'nextknotport',
    avatarDescriptor: {
      source: 'generated',
      style: 'gaze-3d',
      seed: 'nextknotport',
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
    joinedAt: '2026-12-08T00:00:00.000Z',
    leftAt: null
  }
}

function makeDelegationFixture(
  idSuffix: string,
  overrides: Partial<DelegationView> = {}
): DelegationView {
  return {
    id: DelegationIdSchema.parse(`0193a600-1122-7000-8abc-0011223345${idSuffix}`),
    conversationId: DM_CONV_ID,
    originMessageId: ServerMessageIdSchema.parse(`0193a600-1122-7000-8abc-0011223346${idSuffix}`),
    clientOperationId: `0193a600-1122-7000-8abc-0011223347${idSuffix}`,
    fromAccountId: PEER_ID,
    fromKind: 'person',
    fromBotId: null,
    toAccountId: ME_ID,
    toKind: 'person',
    toBotId: null,
    passedFromBotId: null,
    purpose: 'handoff',
    subject: 'Delegation',
    details: '',
    passToOwner: false,
    state: 'requested',
    resumeTo: null,
    questionText: null,
    questionAskerKind: null,
    questionAskerId: null,
    resultText: null,
    resultAttachmentIds: [],
    declineReason: null,
    version: 1,
    createdAt: '2026-12-08T18:00:00Z',
    updatedAt: '2026-12-08T18:00:00Z',
    settledAt: null,
    ...overrides
  }
}

function makeBotItem(overrides: Partial<BotItem> & { uid: string; number: number }): BotItem {
  const now = Date.now()
  return {
    owner: { botId: BOT_ID, name: 'nextknotport' },
    title: 'Bot item',
    description: null,
    doneMeans: null,
    status: 'waiting',
    chat: { id: 'sess-nextknotport-dev', kind: 'chat', title: 'dev' },
    madeBy: null,
    question: null,
    closeNote: null,
    wait: null,
    links: [],
    version: 1,
    lastEventId: 'e2',
    othersLastEventId: 'e2',
    snoozedUntil: null,
    lastActivityAt: now - 3_600_000,
    createdAt: now - 7_200_000,
    updatedAt: now - 3_600_000,
    closedAt: null,
    ...overrides
  }
}

const ensureScopeMock = vi.fn(async (args: { kind: 'people' | 'group'; scopeId: string }) => ({
  scopeKey: `${args.kind}-${args.scopeId}`,
  scopeDir: `/tmp/knotport-test/conversations/${args.kind}-${args.scopeId}`,
  memoryFilePath: `/tmp/knotport-test/conversations/${args.kind}-${args.scopeId}/MEMORY.md`,
  memoryDir: `/tmp/knotport-test/conversations/${args.kind}-${args.scopeId}/memory`,
  filesDir: `/tmp/knotport-test/conversations/${args.kind}-${args.scopeId}/files`
}))

beforeEach(() => {
  clearPersistedConversationAssociatedTabs()
  useAppStore.setState(useAppStore.getInitialState(), true)
  resetChatClientStoreForTest()
  ensureScopeMock.mockClear()
  mockBotRpc.mockReset()
  mockBots = []
  mockGroups = [makeGroup()]
  mockChatSnapshot = { status: 'off' }
  mockDelegations = []
  mockTasksJson = '[]'

  ;(window as unknown as { api: unknown }).api = {
    ...(window as unknown as { api?: Record<string, unknown> }).api,
    chat: {
      snapshot: vi.fn(async () => mockChatSnapshot),
      history: vi.fn(async () => ({ ok: false, error: { kind: 'off' } })),
      groupHistory: vi.fn(async () => ({ ok: false, error: { kind: 'off' } })),
      onChanged: vi.fn(() => () => {}),
      listDelegations: vi.fn(async () => ({ ok: true as const, value: mockDelegations })),
      ensureScope: ensureScopeMock
    },
    fs: {
      readFile: vi.fn(async () => ({ content: mockTasksJson, isBinary: false })),
      writeFile: vi.fn(async () => {})
    }
  }
})

afterEach(() => {
  cleanup()
  clearPersistedConversationAssociatedTabs()
  resetChatClientStoreForTest()
  clearConversationNeedsYou(`contact:${ME_ID}:${PEER_ID}`)
  clearConversationNeedsYou(`group:${ME_ID}:${GROUP_ID}`)
  vi.restoreAllMocks()
})

describe('Home + Files + Bots Right Sidebar for People 1:1 DM & Group chat', () => {
  it('enables right sidebar for contact-chat and group-chat and limits tabs to Home + Files + Bots', () => {
    expect(canShowRightSidebarForView('contact-chat')).toBe(true)
    expect(canShowRightSidebarForView('group-chat')).toBe(true)

    const items = getDefaultRightSidebarActivityItems({
      t: (_key, fallback) => fallback ?? '',
      explorerShortcut: '',
      sourceControlShortcut: '',
      checksShortcut: '',
      portsShortcut: '',
      isConversationChat: true,
      needsYou: 3
    })
    const visible = getVisibleRightSidebarActivityItems(items, {
      isFolder: false,
      isFolderWorkspace: false,
      hasRemoteHost: false,
      isBot: false,
      isConversationChat: true
    })

    expect(visible.map((item) => item.title)).toEqual(['Home', 'Files', 'Bots'])
    expect(visible.every((item) => item.labeledTab)).toBe(true)
    expect(visible[0]?.count).toBe(3)
  })

  it('mounts Home + Files + Bots right sidebar for People 1:1 DM and switches cleanly between tabs', async () => {
    useAppStore.setState({
      activeView: 'contact-chat',
      activeContactChat: { accountId: ME_ID, personId: PEER_ID },
      activeGroupChat: null,
      rightSidebarOpen: true,
      rightSidebarTab: 'bot-activity',
      activityBarPosition: 'top'
    })

    const { container } = render(
      <TooltipProvider>
        <RightSidebar />
      </TooltipProvider>
    )

    expect(screen.getByText('Home')).toBeTruthy()
    expect(screen.getByText('Files')).toBeTruthy()
    expect(screen.queryByText('Connectors')).toBeNull()
    expect(screen.queryByText('Chats')).toBeNull()
    expect(
      container.querySelector(`[data-conversation-home-panel="contact:${ME_ID}:${PEER_ID}"]`)
    ).toBeTruthy()
    expect(screen.getByText('Private alias')).toBeTruthy()

    act(() => {
      publishConversationNeedsYou(`contact:${ME_ID}:${PEER_ID}`, 2)
    })
    expect(screen.getByText('2')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Files/i }))
    await waitFor(() => {
      const scope = { accountId: ME_ID, kind: 'people', scopeId: PEER_ID, title: 'Riya Patel' }
      expect(ensureScopeMock).toHaveBeenCalledWith(scope)
      const explorer = container.querySelector('[data-mock-file-explorer]')
      expect(explorer?.getAttribute('data-root-path')).toBe(
        `/tmp/knotport-test/conversations/people-${PEER_ID}`
      )
    })
    // Bots replying to Riya read the memory this titles.
    expect(JSON.stringify(ensureScopeMock.mock.calls)).not.toContain('Private alias')
    fireEvent.click(screen.getByRole('button', { name: /Bots/i }))
    const bots = await screen.findByRole('region', { name: 'Bot settings' })
    expect(bots.getAttribute('data-conversation-bot-settings')).toBe('direct')
  })

  it('mounts Home + Files + Bots right sidebar for Group chat and switches cleanly between tabs', async () => {
    useAppStore.setState({
      activeView: 'group-chat',
      activeContactChat: null,
      activeGroupChat: { accountId: ME_ID, conversationId: GROUP_ID },
      rightSidebarOpen: true,
      rightSidebarTab: 'bot-activity',
      activityBarPosition: 'top'
    })

    const { container } = render(
      <TooltipProvider>
        <RightSidebar />
      </TooltipProvider>
    )

    expect(screen.getByText('Home')).toBeTruthy()
    expect(screen.getByText('Files')).toBeTruthy()
    expect(
      container.querySelector(`[data-conversation-home-panel="group:${ME_ID}:${GROUP_ID}"]`)
    ).toBeTruthy()
    expect(screen.getByText('Product Sync')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Files/i }))
    await waitFor(() => {
      expect(ensureScopeMock).toHaveBeenCalledWith({
        accountId: ME_ID,
        kind: 'group',
        scopeId: GROUP_ID,
        title: 'Product Sync'
      })
      const explorer = container.querySelector('[data-mock-file-explorer]')
      expect(explorer?.getAttribute('data-root-path')).toBe(
        `/tmp/knotport-test/conversations/group-${GROUP_ID}`
      )
    })
    fireEvent.click(screen.getByRole('button', { name: /Bots/i }))
    const bots = await screen.findByRole('region', { name: 'Bot settings' })
    expect(bots.getAttribute('data-conversation-bot-settings')).toBe('group')
  })

  it('skips fs.readFile when tasks.json does not exist yet so opening a conversation logs no ENOENT', async () => {
    const pathExistsMock = vi.fn(async () => false)
    const readFileMock = vi.fn(async () => ({ content: '[]', isBinary: false }))
    ;(window as unknown as { api: { fs: Record<string, unknown> } }).api.fs = {
      pathExists: pathExistsMock,
      readFile: readFileMock,
      writeFile: vi.fn(async () => {})
    }

    useAppStore.setState({
      activeView: 'contact-chat',
      activeContactChat: { accountId: ME_ID, personId: PEER_ID },
      activeGroupChat: null,
      rightSidebarOpen: true,
      rightSidebarTab: 'bot-activity',
      activityBarPosition: 'top'
    })

    render(
      <TooltipProvider>
        <RightSidebar />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(pathExistsMock).toHaveBeenCalledWith({
        filePath: `/tmp/knotport-test/conversations/people-${PEER_ID}/tasks.json`
      })
    })
    expect(readFileMock).not.toHaveBeenCalled()
  })

  it('shows ZERO unrelated Bot items from dev / Home Chat in People DM Home when a Bot is invited', async () => {
    mockBots = [NEXTKNOTPORT_BOT]
    mockChatSnapshot = makeReadySnapshot({
      conversationsByPeer: { [PEER_ID]: makeDirectConv() },
      botSessionIdsByConversation: {}
    })

    // Even if an older host ignores `chatIds` and returns unrelated `dev` / `Home Chat` items,
    // strict client scoping must drop every single one of them and show the clean empty state.
    mockBotRpc.mockResolvedValue({
      items: [
        makeBotItem({
          uid: 'dev-item-43',
          number: 43,
          status: 'needs_you',
          title: 'Unrelated dev workflow item',
          chat: { id: 'sess-nextknotport-dev', kind: 'chat', title: 'dev' }
        }),
        makeBotItem({
          uid: 'home-item-44',
          number: 44,
          status: 'waiting',
          title: 'Unrelated Home Chat item',
          chat: { id: 'sess-nextknotport-home', kind: 'home', title: null }
        }),
        makeBotItem({
          uid: 'dev-closed-1',
          number: 37,
          status: 'done',
          title: 'Unrelated closed dev item',
          chat: { id: 'sess-nextknotport-dev', kind: 'chat', title: 'dev' }
        })
      ],
      counts: { needs_you: 1, waiting: 1, done: 25 },
      seenEventId: 'e1'
    })

    useAppStore.setState({
      activeView: 'contact-chat',
      activeContactChat: { accountId: ME_ID, personId: PEER_ID },
      activeGroupChat: null,
      rightSidebarOpen: true,
      rightSidebarTab: 'bot-activity',
      activityBarPosition: 'top'
    })

    render(
      <TooltipProvider>
        <RightSidebar />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(mockBotRpc).toHaveBeenCalled()
    })

    expect(screen.queryByRole('switch', { name: /mention nextknotport/ })).toBeNull()
    expect(screen.queryByText('Unrelated dev workflow item')).toBeNull()
    expect(screen.queryByText('Unrelated Home Chat item')).toBeNull()
    expect(screen.queryByText('Unrelated closed dev item')).toBeNull()
    expect(screen.queryByText('Closed')).toBeNull()
    expect(screen.getByText('No tasks in this chat yet')).toBeTruthy()
  })

  it('shows ZERO unrelated Bot items in Group Home when a Bot with dev / Home Chat items is invited', async () => {
    mockBots = [NEXTKNOTPORT_BOT]
    mockGroups = [makeGroup([makeInvitedBotMember()])]
    mockChatSnapshot = makeReadySnapshot({
      groups: mockGroups,
      botSessionIdsByConversation: {}
    })

    mockBotRpc.mockResolvedValue({
      items: [
        makeBotItem({
          uid: 'dev-item-43',
          number: 43,
          status: 'waiting',
          title: 'Unrelated dev group leak',
          chat: { id: 'sess-nextknotport-dev', kind: 'chat', title: 'dev' }
        })
      ],
      counts: { waiting: 1, done: 12 },
      seenEventId: 'e1'
    })

    useAppStore.setState({
      activeView: 'group-chat',
      activeContactChat: null,
      activeGroupChat: { accountId: ME_ID, conversationId: GROUP_ID },
      rightSidebarOpen: true,
      rightSidebarTab: 'bot-activity',
      activityBarPosition: 'top'
    })

    render(
      <TooltipProvider>
        <RightSidebar />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(mockBotRpc).toHaveBeenCalled()
    })

    expect(screen.queryByText('Unrelated dev group leak')).toBeNull()
    expect(screen.getByText('No tasks in this chat yet')).toBeTruthy()
  })

  it('shows ONLY items, tasks, delegations, and handoffs scoped to THIS conversation as crisp single-line rows', async () => {
    const now = Date.now()
    mockBots = [NEXTKNOTPORT_BOT]
    mockChatSnapshot = makeReadySnapshot({
      conversationsByPeer: { [PEER_ID]: { ...makeDirectConv(), latestSequence: 2 } },
      botSessionIdsByConversation: {
        [DM_CONV_ID]: ['bot-group-member-riya-dm'],
        [OTHER_DM_CONV_ID]: ['bot-group-member-other-dm']
      },
      revision: 2
    })

    mockTasksJson = JSON.stringify([
      {
        id: 'local-task-1',
        title: 'Confirm Q4 rollout timeline',
        status: 'working',
        createdAt: now - 600_000,
        updatedAt: now - 300_000
      }
    ])

    mockDelegations = [
      makeDelegationFixture('10', {
        subject: 'Review design deck',
        details: 'Please double-check slide 4',
        createdAt: new Date(now - 900_000).toISOString(),
        updatedAt: new Date(now - 900_000).toISOString()
      }),
      makeDelegationFixture('99', {
        conversationId: OTHER_DM_CONV_ID,
        fromAccountId: OTHER_PEER_ID,
        subject: 'Unrelated other DM delegation',
        createdAt: new Date(now - 900_000).toISOString(),
        updatedAt: new Date(now - 900_000).toISOString()
      })
    ]

    mockBotRpc.mockResolvedValue({
      items: [
        makeBotItem({
          uid: 'scoped-dm-item-88',
          number: 88,
          status: 'waiting',
          title: 'Follow up with Riya on release notes',
          chat: { id: 'bot-group-member-riya-dm', kind: 'chat', title: 'dev' }
        }),
        makeBotItem({
          uid: 'scoped-handoff-item-89',
          number: 89,
          status: 'working',
          title: 'Investigate handoff bug from this DM',
          chat: { id: 'sess-handoff-riya', kind: 'chat', title: 'spawned-subchat-place' }
        }),
        makeBotItem({
          uid: 'unrelated-dev-item-43',
          number: 43,
          status: 'waiting',
          title: 'Unrelated dev task',
          chat: { id: 'sess-nextknotport-dev', kind: 'chat', title: 'dev' }
        }),
        makeBotItem({
          uid: 'unrelated-other-dm-item-45',
          number: 45,
          status: 'waiting',
          title: 'Unrelated other DM task',
          chat: { id: 'bot-group-member-other-dm', kind: 'chat', title: 'Alex' }
        })
      ],
      counts: { waiting: 3, working: 1 },
      seenEventId: 'e1'
    })

    const makeTab = (
      id: string,
      originId: AccountId,
      conversationId: typeof DM_CONV_ID,
      title: string,
      sessionId: string
    ) => ({
      id,
      originKind: 'people' as const,
      accountId: ME_ID,
      originId,
      conversationId,
      kind: 'agent-chat' as const,
      title,
      worktreeId: 'folder:fw-nextknotport',
      tabId: `agent-session:${sessionId}`,
      sessionId,
      agent: 'claude' as const,
      botId: BOT_ID,
      botHostId: 'local' as const,
      botName: 'nextknotport',
      source: 'handoff' as const,
      inheritedContext: true,
      createdAt: now - 300_000,
      updatedAt: now - 300_000
    })
    act(() => {
      const store = useAppStore.getState()
      store.attachConversationTab(
        makeTab(
          'tab-handoff-riya',
          PEER_ID,
          DM_CONV_ID,
          'nextknotport · Handoff fix',
          'sess-handoff-riya'
        ),
        { activate: false }
      )
      store.attachConversationTab(
        makeTab(
          'tab-handoff-other',
          OTHER_PEER_ID,
          OTHER_DM_CONV_ID,
          'Unrelated Alex handoff',
          'sess-handoff-other'
        ),
        { activate: false }
      )
    })

    useAppStore.setState({
      activeView: 'contact-chat',
      activeContactChat: { accountId: ME_ID, personId: PEER_ID },
      activeGroupChat: null,
      rightSidebarOpen: true,
      rightSidebarTab: 'bot-activity',
      activityBarPosition: 'top'
    })

    const { container } = render(
      <TooltipProvider>
        <RightSidebar />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(screen.getByText('Follow up with Riya on release notes')).toBeTruthy()
      expect(screen.getByText('Investigate handoff bug from this DM')).toBeTruthy()
      expect(screen.getByText('Confirm Q4 rollout timeline')).toBeTruthy()
      expect(screen.getByText('Review design deck')).toBeTruthy()
      expect(screen.getByText('nextknotport · Handoff fix')).toBeTruthy()
    })

    // Unrelated items, delegations, and other-DM tabs must NEVER appear.
    expect(screen.queryByText('Unrelated dev task')).toBeNull()
    expect(screen.queryByText('Unrelated other DM task')).toBeNull()
    expect(screen.queryByText('Unrelated other DM delegation')).toBeNull()
    expect(screen.queryByText('Unrelated Alex handoff')).toBeNull()

    // Every rendered row is single-line, but for the question of one that needs the viewer: NO "dev" or "handoff" second subtitle line!
    const botRow88 = container.querySelector('[data-bot-item="88"]')
    expect(botRow88).not.toBeNull()
    expect(botRow88?.textContent).not.toContain('dev')
    const botRow89 = container.querySelector('[data-bot-item="89"]')
    expect(botRow89).not.toBeNull()
    expect(botRow89?.textContent).not.toContain('spawned-subchat-place')

    const delegationRow = container.querySelector('[data-delegation-panel-row]')
    expect(delegationRow?.querySelector('[data-bot-item-owner-action]')?.textContent).toBe(
      'Accept this request?'
    )
    expect(delegationRow?.querySelector('p')).toBeNull()

    const taskRow = container.querySelector('[data-conversation-task-row="local-task-1"]')
    expect(taskRow?.hasAttribute('data-single-line-row')).toBe(true)

    const tabRow = container.querySelector('[data-conversation-home-tab-row="tab-handoff-riya"]')
    expect(tabRow?.hasAttribute('data-single-line-row')).toBe(true)
  })

  it('never renders Working rows or spinners in right-sidebar Home for offline/offline-queued Bot runs or unaccepted Bot delegations, and syncs live on claim/complete', async () => {
    let listener: ((event: ChatChangedEvent) => void) | null = null
    const offlineMember = { ...makeInvitedBotMember(), hostOnline: false }
    const onlineMember = { ...makeInvitedBotMember(), hostOnline: true }
    mockGroups = [makeGroup([offlineMember])]

    const offlineRun: ActiveAgentRunView = {
      runId: 'home-run-offline',
      conversationId: GROUP_ID,
      botId: BOT_ID,
      ownerAccountId: ME_ID,
      state: 'offline',
      startedAt: null,
      stepLabel: null
    }
    const queuedOfflineRun: ActiveAgentRunView = {
      runId: 'home-run-queued-offline',
      conversationId: GROUP_ID,
      botId: BOT_ID,
      ownerAccountId: ME_ID,
      state: 'queued',
      startedAt: 1_000,
      stepLabel: null
    }
    const requestedBotDelegation = makeDelegationFixture('21', {
      conversationId: GROUP_ID,
      fromAccountId: ME_ID,
      toAccountId: PEER_ID,
      toKind: 'bot',
      toBotId: BOT_ID,
      subject: 'Pending offline bot request'
    })

    mockDelegations = [requestedBotDelegation]
    mockChatSnapshot = makeReadySnapshot({
      groups: mockGroups,
      activeAgentRunsByConversation: { [GROUP_ID]: [offlineRun, queuedOfflineRun] }
    })
    ;(window as unknown as { api: { chat: Record<string, unknown> } }).api.chat.onChanged = vi.fn(
      (cb: (event: ChatChangedEvent) => void) => {
        listener = cb
        return () => {
          listener = null
        }
      }
    )

    useAppStore.setState({
      activeView: 'group-chat',
      activeContactChat: null,
      activeGroupChat: { accountId: ME_ID, conversationId: GROUP_ID },
      rightSidebarOpen: true,
      rightSidebarTab: 'bot-activity',
      activityBarPosition: 'top'
    })

    const { container, rerender } = render(
      <TooltipProvider>
        <RightSidebar />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(screen.getByText('Pending offline bot request')).toBeTruthy()
    })

    // Requested Bot delegation stays in `waiting` (NOT `working`), and offline runs render NO spinner/Working section.
    expect(container.querySelector('[data-delegation-panel-bucket="waiting"]')).not.toBeNull()
    expect(container.querySelector('[data-delegation-panel-bucket="working"]')).toBeNull()
    expect(container.querySelector('[data-conversation-home-active-runs]')).toBeNull()
    expect(container.querySelector('[data-live-generating="true"]')).toBeNull()

    // Bot comes online and starts working: live Working row appears in Home immediately.
    mockGroups = [makeGroup([onlineMember])]
    mockChatSnapshot = makeReadySnapshot({
      groups: mockGroups,
      activeAgentRunsByConversation: {
        [GROUP_ID]: [
          { ...offlineRun, state: 'working', startedAt: 2_000, stepLabel: 'Checking build' }
        ]
      },
      revision: 2
    })
    act(() => {
      listener?.({ snapshot: mockChatSnapshot, touchedConversationIds: [GROUP_ID] })
    })
    rerender(
      <TooltipProvider>
        <RightSidebar />
      </TooltipProvider>
    )

    // The request the bot works on says so itself, with no second row for the run.
    expect(container.querySelector('[data-delegation-panel-bucket="working"]')).not.toBeNull()
    expect(container.querySelector('[data-delegation-panel-bucket="waiting"]')).toBeNull()
    expect(container.querySelector('[data-conversation-home-active-runs]')).toBeNull()

    // Run ends: live Working section clears immediately.
    mockChatSnapshot = makeReadySnapshot({
      groups: mockGroups,
      activeAgentRunsByConversation: {},
      revision: 3
    })
    act(() => {
      listener?.({ snapshot: mockChatSnapshot, touchedConversationIds: [GROUP_ID] })
    })

    expect(container.querySelector('[data-delegation-panel-bucket="waiting"]')).not.toBeNull()
    expect(container.querySelector('[data-delegation-panel-bucket="working"]')).toBeNull()
    expect(container.querySelector('[data-conversation-home-active-runs]')).toBeNull()
    expect(container.querySelector('[data-live-generating="true"]')).toBeNull()
  })
})
