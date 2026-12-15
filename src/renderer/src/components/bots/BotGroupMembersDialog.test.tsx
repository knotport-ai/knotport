// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import {
  BotIdSchema,
  ConversationIdSchema,
  type GroupConversationView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { ConfirmationDialogProvider } from '../dismiss/confirmation/confirmation-dialog'
import { SidebarGroupsSection } from './SidebarGroupsSection'
import { canCreateGroupSelection, suggestGroupName } from './BotGroupMembersDialogUnified'

const LIN = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const MEI = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const SHU = AccountIdSchema.parse('acct_33333333333333333333333333333333')

const createGroupMock = vi.fn().mockResolvedValue({ ok: true, value: { id: 'grp-1' } })
const leaveGroupMock = vi.fn().mockResolvedValue({
  ok: true,
  value: { removed: true, conversation: null }
})

const TEST_BOTS: readonly Bot[] = [
  {
    id: 'bot_remember',
    name: 'Remember anything',
    hostId: 'local',
    folder: 'remember',
    folderWorkspaceId: 'fw-remember',
    agent: 'claude',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: null,
    createdAt: 1,
    updatedAt: 1
  }
]

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => TEST_BOTS,
  useBotHomeWorkspaces: () => []
}))

vi.mock('@/lib/bot-group-list', () => ({
  useBotGroups: () => []
}))

vi.mock('./use-bot-purposes', () => ({
  useBotPurposes: () => new Map<string, string>()
}))

vi.mock('../people/use-people', () => ({
  usePeople: () => ({
    snapshot: {
      kind: 'ready',
      accountId: SHU,
      contacts: [
        {
          id: LIN,
          name: 'Lin',
          handle: '@lin',
          face: { kind: 'generated', seed: LIN },
          presence: { kind: 'online' }
        },
        {
          id: MEI,
          name: 'Mei',
          handle: '@mei',
          face: { kind: 'generated', seed: MEI },
          presence: { kind: 'offline' }
        }
      ]
    }
  })
}))

const OFF_CHAT_SNAPSHOT = { status: 'off' } as const

vi.mock('../people/chat-client-store', () => ({
  getChatClientStore: () => ({
    getSnapshot: () => OFF_CHAT_SNAPSHOT,
    subscribe: () => () => {},
    api: {
      createGroup: createGroupMock,
      updateGroup: vi.fn().mockResolvedValue({ ok: true, value: {} }),
      addGroupMembers: vi.fn().mockResolvedValue({ ok: true, value: {} }),
      inviteGroupBot: vi.fn().mockResolvedValue({ ok: true, value: {} }),
      updateGroupBot: vi.fn().mockResolvedValue({ ok: true, value: {} }),
      removeGroupBot: vi.fn().mockResolvedValue({ ok: true, value: {} }),
      requestGroupBot: vi.fn().mockResolvedValue({ ok: true, value: undefined }),
      leaveGroup: leaveGroupMock
    }
  }),
  chatErrorSentence: () => 'error'
}))

import { BotGroupMembersDialog } from './BotGroupMembersDialog'

afterEach(() => {
  cleanup()
  createGroupMock.mockClear()
  leaveGroupMock.mockClear()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('BotGroupMembersDialog eligibility and auto-suggested name', () => {
  it('enforces >=2 other people or >=1 bot rule', () => {
    expect(canCreateGroupSelection(0, 0)).toBe(false)
    expect(canCreateGroupSelection(1, 0)).toBe(false)
    expect(canCreateGroupSelection(2, 0)).toBe(true)
    expect(canCreateGroupSelection(0, 1)).toBe(true)
    expect(canCreateGroupSelection(1, 1)).toBe(true)
  })

  it('suggests a name for 1 or more selected members', () => {
    expect(suggestGroupName([])).toBeNull()
    expect(suggestGroupName(['Remember anything'])).toBe('Remember anything')
    expect(suggestGroupName(['Lin', 'Mei'])).toBe('Lin & Mei')
  })

  it('shows "Pick 2+ people or at least 1 bot" initially and enables Create with auto-suggested name once eligible', async () => {
    const onClose = vi.fn()
    const { getByText, getByRole } = render(
      <ConfirmationDialogProvider>
        <BotGroupMembersDialog onClose={onClose} />
      </ConfirmationDialogProvider>
    )

    expect(getByText('Pick 2+ people or at least 1 bot')).toBeTruthy()
    const createBtn = getByRole('button', { name: 'Create' })
    expect(createBtn.hasAttribute('disabled')).toBe(true)

    // Pick 1 person only: still needs 2+ people or 1+ bot.
    fireEvent.click(getByText('Lin'))
    expect(getByText('Pick 2+ people or at least 1 bot')).toBeTruthy()
    expect(createBtn.hasAttribute('disabled')).toBe(true)

    // Pick a second person: now 2+ people (3 counting self) and auto-suggested name enables Create!
    fireEvent.click(getByText('Mei'))
    expect(createBtn.hasAttribute('disabled')).toBe(false)

    // Clicking Create with empty name input automatically uses the suggested name "Lin & Mei".
    fireEvent.click(createBtn)
    await waitFor(() => {
      expect(createGroupMock).toHaveBeenCalledTimes(1)
    })
    expect(createGroupMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Lin & Mei',
        memberAccountIds: [LIN, MEI]
      })
    )
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('creates a group from the Groups sidebar with just one bot and no preselected people', async () => {
    const { getByRole, findByRole } = render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <SidebarGroupsSection onOpenGroup={vi.fn()} />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )

    fireEvent.click(getByRole('button', { name: 'New group' }))
    const dialog = await findByRole('dialog', { name: 'New group' })
    fireEvent.click(within(dialog).getByText('Remember anything'))
    const createBtn = getByRole('button', { name: 'Create' })
    expect(createBtn.hasAttribute('disabled')).toBe(false)

    fireEvent.click(createBtn)
    await waitFor(() => {
      expect(createGroupMock).toHaveBeenCalledTimes(1)
    })
    expect(createGroupMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Remember anything',
        memberAccountIds: []
      })
    )
  })

  it('keeps Leave group enabled for the group owner with >=2 humans and switches away on leave', async () => {
    const groupId = ConversationIdSchema.parse('cd0fb549-750c-4fb0-82f4-04b5fba19f42')
    const twoPersonGroup: GroupConversationView = {
      id: groupId,
      kind: 'group',
      title: 'Two Person Room',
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
          accountId: SHU,
          displayName: 'Shu',
          avatarUrl: null,
          role: 'owner',
          membershipState: 'active',
          lastDeliveredSequence: 0,
          lastReadSequence: 0,
          joinedAt: '2026-12-09T04:05:10Z',
          leftAt: null
        },
        {
          kind: 'person',
          accountId: LIN,
          displayName: 'Lin',
          avatarUrl: null,
          role: 'member',
          membershipState: 'active',
          lastDeliveredSequence: 0,
          lastReadSequence: 0,
          joinedAt: '2026-12-09T04:05:11Z',
          leftAt: null
        }
      ],
      botMembers: [],
      latestSequence: 0,
      deliveredSequence: 0,
      readSequence: 0,
      unreadCount: 0,
      needsYouCount: 0,
      lastMessage: null,
      sidebarOrder: null,
      updatedAt: '2026-12-09T04:05:11Z'
    }
    useAppStore.setState({
      activeView: 'group-chat',
      activeGroupChat: { accountId: SHU, conversationId: groupId },
      groupChatTabs: { accountId: SHU, conversationIds: [groupId] }
    })

    const onClose = vi.fn()
    const { getByRole, findByRole } = render(
      <ConfirmationDialogProvider>
        <BotGroupMembersDialog unifiedGroup={twoPersonGroup} onClose={onClose} />
      </ConfirmationDialogProvider>
    )

    const leaveBtn = getByRole('button', { name: 'Leave group' })
    expect(leaveBtn.hasAttribute('disabled')).toBe(false)

    fireEvent.click(leaveBtn)
    expect(leaveGroupMock).not.toHaveBeenCalled()
    const confirmDialog = await findByRole('dialog', { name: /^Leave .+\?$/ })
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Leave group' }))
    await waitFor(() => {
      expect(leaveGroupMock).toHaveBeenCalledWith({ conversationId: groupId })
    })
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(useAppStore.getState().activeView).toBe('terminal')
    expect(useAppStore.getState().activeGroupChat).toBeNull()
    expect(useAppStore.getState().groupChatTabs).toBeNull()
  })

  it('drops departed member and their bots immediately when unifiedGroup updates while dialog is open', () => {
    const groupId = ConversationIdSchema.parse('cd0fb549-750c-4fb0-82f4-04b5fba19f99')
    const linBotId = BotIdSchema.parse('bot_lin_remote')
    const initialGroup: GroupConversationView = {
      id: groupId,
      kind: 'group',
      title: 'Live Sync Group',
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
          accountId: SHU,
          displayName: 'Shu',
          avatarUrl: null,
          role: 'owner',
          membershipState: 'active',
          lastDeliveredSequence: 0,
          lastReadSequence: 0,
          joinedAt: '2026-12-09T04:05:10Z',
          leftAt: null
        },
        {
          kind: 'person',
          accountId: LIN,
          displayName: 'Lin',
          avatarUrl: null,
          role: 'member',
          membershipState: 'active',
          lastDeliveredSequence: 0,
          lastReadSequence: 0,
          joinedAt: '2026-12-09T04:05:11Z',
          leftAt: null
        }
      ],
      botMembers: [
        {
          kind: 'bot',
          botId: linBotId,
          ownerAccountId: LIN,
          invitedByAccountId: LIN,
          displayName: 'Lin Helper',
          avatarDescriptor: {
            source: 'generated',
            style: 'gaze-3d',
            seed: 'lin-seed',
            rendererVersion: null,
            uploadedAsset: null,
            version: 1
          },
          agentKind: 'claude',
          accessScope: 'participant_conversations',
          mentionableBy: 'members',
          speakingMode: 'conversation',
          membershipState: 'active',
          hostOnline: true,
          joinedAt: '2026-12-09T04:05:12Z',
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
      updatedAt: '2026-12-09T04:05:12Z'
    }

    const afterLinLeftGroup: GroupConversationView = {
      ...initialGroup,
      members: initialGroup.members.map((m) =>
        m.accountId === LIN ? { ...m, membershipState: 'left', leftAt: '2026-12-09T04:10:00Z' } : m
      ),
      botMembers: initialGroup.botMembers.map((b) =>
        b.botId === linBotId ? { ...b, membershipState: 'left', leftAt: '2026-12-09T04:10:00Z' } : b
      )
    }

    const { rerender, queryByText } = render(
      <ConfirmationDialogProvider>
        <BotGroupMembersDialog unifiedGroup={initialGroup} onClose={() => {}} />
      </ConfirmationDialogProvider>
    )

    expect(queryByText('Lin Helper')).toBeTruthy()
    expect(queryByText('1 picked')).toBeTruthy()

    rerender(
      <ConfirmationDialogProvider>
        <BotGroupMembersDialog unifiedGroup={afterLinLeftGroup} onClose={() => {}} />
      </ConfirmationDialogProvider>
    )

    expect(queryByText('Lin Helper')).toBeNull()
    expect(queryByText('1 picked')).toBeNull()
  })
})
