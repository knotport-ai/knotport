// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  type GroupConversationView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { SidebarGroupsSection } from './SidebarGroupsSection'
import UnifiedGroupChatPage from './UnifiedGroupChatPage'

const OWNER_ID = AccountIdSchema.parse('acct_e4874ae8546e43cb89a730d57f5b614d')
const PEER_ID = AccountIdSchema.parse('acct_5d884990581e4edf822a8bc5c99e2dfa')
const GROUP_ID = ConversationIdSchema.parse('cd0fb549-750c-4fb0-82f4-04b5fba19f42')
const BOT_ID = BotIdSchema.parse('9390b5c9-29f5-4281-8d51-7ce5a1c66f1b')

const SAMPLE_GROUP: GroupConversationView = {
  id: GROUP_ID,
  kind: 'group',
  title: 'C UFishAI & nextknotport',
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
      accountId: PEER_ID,
      displayName: 'C UFishAI',
      avatarUrl: 'https://lh3.googleusercontent.com/a/example=s96-c',
      role: 'member',
      membershipState: 'active',
      lastDeliveredSequence: 0,
      lastReadSequence: 0,
      joinedAt: '2026-12-09T04:05:10Z',
      leftAt: null
    },
    {
      kind: 'person',
      accountId: OWNER_ID,
      displayName: 'Sam York',
      avatarUrl:
        'knotport-avatar://dicebear-js-11.2.0/glass/552de48d5d824933a7987bc62d10ffa5?version=1',
      role: 'owner',
      membershipState: 'active',
      lastDeliveredSequence: 0,
      lastReadSequence: 0,
      joinedAt: '2026-12-09T04:05:10Z',
      leftAt: null
    }
  ],
  botMembers: [
    {
      kind: 'bot',
      botId: BOT_ID,
      ownerAccountId: OWNER_ID,
      invitedByAccountId: OWNER_ID,
      displayName: 'nextknotport',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: BOT_ID,
        rendererVersion: 'gaze-3d-v1',
        uploadedAsset: null,
        version: 1
      },
      agentKind: 'antigravity',
      accessScope: 'participant_conversations',
      mentionableBy: 'members',
      speakingMode: 'conversation',
      membershipState: 'active',
      hostOnline: true,
      joinedAt: '2026-12-09T04:05:10Z',
      leftAt: null
    }
  ],
  latestSequence: 0,
  deliveredSequence: 0,
  readSequence: 0,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: null,
  updatedAt: '2026-12-09T04:05:10Z'
}

let mockAccountId = PEER_ID
let mockGroups: readonly GroupConversationView[] = [SAMPLE_GROUP]
const decline = async (): Promise<boolean> => false

vi.mock('./use-unified-groups', () => ({
  useUnifiedGroups: () => ({
    accountId: mockAccountId,
    reachable: true,
    groups: mockGroups
  })
}))

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [],
  useBotHomeWorkspaces: () => []
}))

vi.mock('@/lib/bot-group-list', () => ({
  useBotGroups: () => []
}))

beforeEach(() => {
  mockAccountId = PEER_ID
  mockGroups = [SAMPLE_GROUP]
  useAppStore.setState(useAppStore.getInitialState(), true)
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('SidebarGroupsSection unified groups', () => {
  it('opens the unified group chat page, renders singular bot count, and resolves peer avatars cleanly', () => {
    const onOpenGroup = vi.fn()
    const { container } = render(
      <ConfirmationDialogContext.Provider value={decline}>
        <TooltipProvider>
          <SidebarGroupsSection onOpenGroup={onOpenGroup} />
          <UnifiedGroupChatPage />
        </TooltipProvider>
      </ConfirmationDialogContext.Provider>
    )

    const row = container.querySelector<HTMLElement>(`[data-unified-group-row="${GROUP_ID}"]`)
    expect(row).not.toBeNull()
    expect(screen.getByText('2 people · 1 bot')).toBeTruthy()
    expect(row?.getAttribute('aria-current')).toBeNull()
    expect(container.querySelector(`[data-unified-group-chat="${GROUP_ID}"]`)).toBeNull()

    // Peer window renders all 3 avatars (2 people + 1 remote bot) in a 2x2 grid with no broken URI.
    const mosaic = row?.querySelector<HTMLElement>('[data-testid="bot-group-mosaic"]')
    expect(mosaic?.getAttribute('data-mosaic-grid')).toBe('2x2')
    expect(row?.querySelectorAll('[data-mosaic-tile]')).toHaveLength(3)
    for (const img of row?.querySelectorAll<HTMLImageElement>('img') ?? []) {
      expect(img.getAttribute('src')).toMatch(/^data:image\/svg\+xml/)
    }

    fireEvent.click(row!)

    const state = useAppStore.getState()
    expect(state.activeView).toBe('group-chat')
    expect(state.activeGroupChat).toEqual({ accountId: PEER_ID, conversationId: GROUP_ID })
    expect(state.groupChatTabs).toEqual({ accountId: PEER_ID, conversationIds: [GROUP_ID] })
    expect(onOpenGroup).toHaveBeenCalledTimes(1)
    expect(row?.getAttribute('aria-current')).toBe('true')

    const chatPage = container.querySelector<HTMLElement>(`[data-unified-group-chat="${GROUP_ID}"]`)
    expect(chatPage).not.toBeNull()
    expect(
      chatPage?.querySelector<HTMLTextAreaElement>('textarea')?.getAttribute('placeholder')
    ).toBe('Message C UFishAI & nextknotport')
  })

  it('never shows "Asked to bring a bot" as the sidebar group preview subtitle', () => {
    mockGroups = [
      {
        ...SAMPLE_GROUP,
        lastMessage: {
          clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440888'),
          senderId: OWNER_ID,
          senderKind: 'system',
          senderBotId: null,
          kind: 'bot_invite_request',
          body: 'Asked to bring a bot',
          createdAt: '2026-12-09T04:10:00Z',
          serverSeq: 4,
          state: 'read'
        }
      }
    ]

    render(
      <ConfirmationDialogContext.Provider value={decline}>
        <TooltipProvider>
          <SidebarGroupsSection onOpenGroup={vi.fn()} />
        </TooltipProvider>
      </ConfirmationDialogContext.Provider>
    )

    expect(screen.queryByText('Asked to bring a bot')).toBeNull()
    expect(screen.getByText('2 people · 1 bot')).toBeTruthy()
  })

  it('keeps peer-left and closed groups visible with named event previews and a quiet Closed badge', () => {
    const CLOSED_GROUP_ID = ConversationIdSchema.parse('cd0fb549-750c-4fb0-82f4-04b5fba19f99')
    mockAccountId = OWNER_ID
    mockGroups = [
      {
        ...SAMPLE_GROUP,
        members: SAMPLE_GROUP.members.map((m) =>
          m.accountId === PEER_ID
            ? { ...m, membershipState: 'left', leftAt: '2026-12-09T04:12:00Z' }
            : m
        ),
        botMembers: [],
        lastMessage: {
          clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440889'),
          senderId: PEER_ID,
          senderKind: 'system',
          senderBotId: null,
          kind: 'event',
          // Even if the server sent a legacy generic body, metadata resolves the real display name.
          body: 'Left the group',
          metadata: {
            event: 'left',
            reason: 'left',
            account_id: PEER_ID,
            actor_account_id: PEER_ID
          },
          createdAt: '2026-12-09T04:12:00Z',
          serverSeq: 5,
          state: 'read'
        }
      },
      {
        ...SAMPLE_GROUP,
        id: CLOSED_GROUP_ID,
        title: 'Release Archive',
        closedAt: '2026-12-09T04:15:00Z',
        closedByAccountId: OWNER_ID,
        lastMessage: {
          clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440890'),
          senderId: OWNER_ID,
          senderKind: 'system',
          senderBotId: null,
          kind: 'event',
          body: 'Group closed',
          metadata: {
            event: 'closed',
            closed_by_account_id: OWNER_ID
          },
          createdAt: '2026-12-09T04:15:00Z',
          serverSeq: 6,
          state: 'read'
        }
      }
    ]

    const { container } = render(
      <ConfirmationDialogContext.Provider value={decline}>
        <TooltipProvider>
          <SidebarGroupsSection onOpenGroup={vi.fn()} />
        </TooltipProvider>
      </ConfirmationDialogContext.Provider>
    )

    const leftRow = container.querySelector<HTMLElement>(`[data-unified-group-row="${GROUP_ID}"]`)
    const closedRow = container.querySelector<HTMLElement>(
      `[data-unified-group-row="${CLOSED_GROUP_ID}"]`
    )
    expect(leftRow).not.toBeNull()
    expect(closedRow).not.toBeNull()
    expect(screen.getByText('C UFishAI left the group')).toBeTruthy()
    expect(closedRow?.querySelector('[data-unified-group-closed-badge]')?.textContent).toBe(
      'Closed'
    )
    expect(screen.getByText('Sam York closed the group')).toBeTruthy()
  })

  it('renders owner_transferred event preview in the sidebar row', () => {
    mockAccountId = PEER_ID
    mockGroups = [
      {
        ...SAMPLE_GROUP,
        members: SAMPLE_GROUP.members.map((m) =>
          m.accountId === OWNER_ID
            ? { ...m, membershipState: 'left', leftAt: '2026-12-09T04:12:00Z' }
            : { ...m, role: 'owner' }
        ),
        lastMessage: {
          clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440891'),
          senderId: OWNER_ID,
          senderKind: 'system',
          senderBotId: null,
          kind: 'event',
          body: 'Group ownership was transferred',
          metadata: {
            event: 'owner_transferred',
            actor_account_id: OWNER_ID,
            actor_display_name: 'Sam York',
            new_owner_account_id: PEER_ID,
            new_owner_display_name: 'C UFishAI'
          },
          createdAt: '2026-12-09T04:12:01Z',
          serverSeq: 6,
          state: 'read'
        }
      }
    ]

    render(
      <ConfirmationDialogContext.Provider value={decline}>
        <TooltipProvider>
          <SidebarGroupsSection onOpenGroup={vi.fn()} />
        </TooltipProvider>
      </ConfirmationDialogContext.Provider>
    )

    expect(screen.getByText('C UFishAI is now the group owner')).toBeTruthy()
  })
})

describe('SidebarGroupsSection empty state', () => {
  function renderEmpty(): void {
    render(
      <ConfirmationDialogContext.Provider value={decline}>
        <TooltipProvider>
          <SidebarGroupsSection onOpenGroup={vi.fn()} />
        </TooltipProvider>
      </ConfirmationDialogContext.Provider>
    )
  }

  it('says which groups need an account and signs in right there while signed out', () => {
    mockGroups = []
    const connect = vi.fn(async () => null)
    useAppStore.setState({
      connectCurrentKnotportProfile: connect,
      knotportProfileAuthStatus: {
        activeProfileId: 'default',
        configured: true,
        state: 'local',
        persistence: 'none'
      }
    })
    renderEmpty()

    expect(screen.getByText('Create a group with people or bots')).toBeTruthy()
    expect(
      screen.getByText('Groups with people need an account. Bot-only groups work now.')
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in or create account' }))
    expect(connect).toHaveBeenCalledOnce()
    expect(useAppStore.getState().activeView).not.toBe('settings')
  })

  it('keeps the plain hint once signed in', () => {
    mockGroups = []
    useAppStore.setState({
      knotportProfileAuthStatus: {
        activeProfileId: 'default',
        configured: true,
        state: 'connected',
        persistence: 'encrypted'
      }
    })
    renderEmpty()

    expect(screen.getByText('Create a group with people or bots')).toBeTruthy()
    expect(
      screen.queryByText('Groups with people need an account. Bot-only groups work now.')
    ).toBeNull()
    expect(screen.queryByRole('button', { name: 'Sign in or create account' })).toBeNull()
  })
})
