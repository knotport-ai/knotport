// @vitest-environment happy-dom
import { act, cleanup, render, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { BotGroupSidebarEntry } from '@/components/bots/BotGroupSidebarEntry'
import { BotSidebarEntry } from '@/components/bots/BotSidebarEntry'
import { UnifiedGroupRow } from '@/components/bots/UnifiedGroupRow'
import { PersonSidebarRow } from '@/components/people/PersonSidebarRow'
import { resetChatClientStoreForTest } from '@/components/people/chat-client-store'
import type { ContactView } from '@/components/people/people-view-model'
import { TooltipProvider } from '@/components/ui/tooltip'
import type * as BotCatalog from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import {
  clearPersistedConversationAssociatedTabs,
  conversationOriginKey
} from '@/store/slices/ui/conversation-associated-tabs'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { emptyChatTopics } from '../../../../shared/bots/bot-chat-topics'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import {
  ConversationIdSchema,
  type GroupConversationView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { getLineageGroupKey } from '../../../../shared/sidebar-list/sections/group-keys'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'

vi.mock('@/lib/bot-catalog', async (importOriginal) => {
  const actual = await importOriginal<typeof BotCatalog>()
  return {
    ...actual,
    useBots: () => []
  }
})

const ME_ID = AccountIdSchema.parse('acct_self_n4')
const PEER_ID = AccountIdSchema.parse('acct_peer_n4')
const GROUP_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-0011223344aa')

const BOT: Bot = {
  id: 'bot-n4',
  name: 'nextknotport',
  hostId: 'local',
  folder: 'nextknotport',
  folderWorkspaceId: 'fw-bot-n4',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'chat-home-n4',
  sidebarOrder: 0,
  createdAt: 1,
  updatedAt: 1
}

const BOT_HOME = makeFolderWorkspace({
  id: 'fw-bot-n4',
  name: 'nextknotport',
  folderPath: '/bots/n4'
})

const HOME_CHAT: BotChatTreeChat = {
  chatId: 'chat-home-n4',
  title: 'Home Chat',
  origin: 'home',
  live: 'idle',
  lastActiveAt: 200,
  unread: false,
  closed: false,
  tab: true,
  running: [],
  runningTotal: 0,
  finished: [],
  finishedTotal: 0,
  failedTotal: 0
}

const SIDE_CHAT: BotChatTreeChat = {
  chatId: 'chat-side-n4',
  title: 'test',
  origin: 'side',
  live: 'idle',
  lastActiveAt: 0,
  unread: false,
  closed: false,
  tab: true,
  running: [],
  runningTotal: 0,
  finished: [],
  finishedTotal: 0,
  failedTotal: 0
}

const LEGACY_GROUP_HOME = makeFolderWorkspace({
  id: 'fw-group-n4',
  name: 'Design & QA Sync',
  folderPath: '/groups/n4'
})

const LEGACY_GROUP: BotGroup = {
  id: 'legacy-group-n4',
  name: 'Design & QA Sync',
  hostId: 'local',
  revision: 1,
  folder: 'design-qa',
  folderWorkspaceId: 'fw-group-n4',
  createdAt: 1,
  speaking: 'when_mentioned',
  members: [{ botId: 'bot-n4', sessionId: 'sess-main' }],
  threads: [{ id: 'thread-voice', createdAt: 2, title: 'Voice V1 thread', members: [] }]
}

const UNIFIED_GROUP: GroupConversationView = {
  id: GROUP_ID,
  kind: 'group',
  title: 'Design & QA Sync',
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
      displayName: 'Sam York',
      avatarUrl: null,
      role: 'owner',
      membershipState: 'active',
      lastDeliveredSequence: 0,
      lastReadSequence: 0,
      joinedAt: '2026-12-08T18:00:00Z',
      leftAt: null
    }
  ],
  botMembers: [],
  latestSequence: 1,
  deliveredSequence: 1,
  readSequence: 1,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: null,
  updatedAt: '2026-12-08T18:00:00Z'
}

const CONTACT: ContactView = {
  id: PEER_ID,
  name: 'C UFishAI',
  handle: '@ufish',
  face: { kind: 'generated', seed: 'seed-ufish' },
  presence: { kind: 'online' },
  agentsAllowed: true
}

function setBotFrontChatTab(chatId: string | null): void {
  const homeKey = folderWorkspaceKey(BOT.folderWorkspaceId)
  const tabId = chatId ? `tab-${chatId}` : null
  useAppStore.setState({
    activeView: 'terminal',
    activeWorktreeId: homeKey,
    activeWorkspaceKey: homeKey,
    activeGroupIdByWorktree: { [homeKey]: 'grp-1' },
    groupsByWorktree: {
      [homeKey]: [
        { id: 'grp-1', worktreeId: homeKey, activeTabId: tabId, tabOrder: tabId ? [tabId] : [] }
      ]
    },
    unifiedTabsByWorktree: {
      [homeKey]: chatId
        ? [
            {
              id: tabId!,
              entityId: chatId,
              contentType: 'agent-session',
              groupId: 'grp-1',
              worktreeId: homeKey,
              label: 'Home Chat',
              customLabel: null,
              color: null,
              sortOrder: 0,
              createdAt: 1
            }
          ]
        : []
    },
    activeTabIdByWorktree: tabId ? { [homeKey]: tabId } : {}
  })
}

beforeEach(() => {
  clearPersistedConversationAssociatedTabs()
  useAppStore.setState(useAppStore.getInitialState(), true)
  resetChatClientStoreForTest()
  Reflect.set(window, 'api', {
    ui: {
      set: async () => {}
    },
    runtime: {
      call: async ({ method }: { method: string }) => {
        if (method === 'bots.chatTree') {
          return { ok: true, result: { chats: [HOME_CHAT, SIDE_CHAT], workspaceChats: {} } }
        }
        if (method === 'bots.chats.group.list') {
          return { ok: true, result: emptyChatTopics() }
        }
        if (method === 'bots.list') {
          return { ok: true, result: { bots: [] } }
        }
        return { ok: true, result: {} }
      }
    }
  })
})

afterEach(() => {
  cleanup()
  clearPersistedConversationAssociatedTabs()
  useAppStore.setState(useAppStore.getInitialState(), true)
  resetChatClientStoreForTest()
  Reflect.deleteProperty(window, 'api')
})

describe('Option N4 globally unified left-sidebar active highlight', () => {
  it('highlights the active chat and yields to the bot row when directly active or collapsed', async () => {
    setBotFrontChatTab(HOME_CHAT.chatId)

    const { container, rerender } = render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <BotSidebarEntry bot={BOT} home={BOT_HOME} isActive onOpen={() => {}} />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )

    // Wait for BotSidebarChats to render from chatTree read.
    await waitFor(() => {
      expect(container.querySelector('[data-bot-sidebar-chat="chat-home-n4"]')).not.toBeNull()
    })

    const parentRow = container.querySelector<HTMLElement>('[data-worktree-card-surface]')!
    const activeChatRow = container.querySelector<HTMLElement>(
      '[data-bot-sidebar-chat="chat-home-n4"]'
    )!
    const inactiveChatRow = container.querySelector<HTMLElement>(
      '[data-bot-sidebar-chat="chat-side-n4"]'
    )!

    // The highlight identifies the active chat, leaving its trailing column for chat status.
    expect(activeChatRow.getAttribute('data-sidebar-active-row')).toBe('true')
    expect(activeChatRow.getAttribute('aria-current')).toBe('true')
    expect(activeChatRow.className).not.toContain('bg-sidebar-accent')
    expect(activeChatRow.querySelector('[data-sidebar-active-dot="true"]')).toBeNull()

    // Inactive child chat has neither active highlight nor dot.
    expect(inactiveChatRow.getAttribute('data-sidebar-active-row')).toBeNull()
    expect(inactiveChatRow.className).not.toContain('bg-sidebar-accent')
    expect(inactiveChatRow.querySelector('[data-sidebar-active-dot="true"]')).toBeNull()

    // Expanded parent Bot row stays quiet — no competing active surface or grey border box,
    // while keeping the agent name bold for hierarchy.
    expect(parentRow.getAttribute('data-sidebar-active-row')).toBeNull()
    expect(parentRow.getAttribute('data-worktree-card-active')).toBeNull()
    expect(parentRow.querySelector('[data-sidebar-active-dot="true"]')).toBeNull()
    const parentBotTitle = parentRow.querySelector<HTMLElement>(
      '[data-worktree-title-inline-rename]'
    )!
    expect(parentBotTitle.className).toContain('font-semibold')
    expect(parentBotTitle.className).toContain('text-sidebar-foreground')

    // When directly active with no highlighted child chat tab, the bot row owns the highlight.
    act(() => {
      setBotFrontChatTab(null)
    })
    rerender(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <BotSidebarEntry bot={BOT} home={BOT_HOME} isActive onOpen={() => {}} />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )
    expect(parentRow.getAttribute('data-sidebar-active-row')).toBe('true')
    expect(parentRow.getAttribute('data-worktree-card-active')).toBeNull()
    expect(parentRow.querySelector('[data-sidebar-active-dot="true"]')).toBeNull()

    // When collapsed while a child chat tab is in front, the highlight returns to the bot row.
    act(() => {
      setBotFrontChatTab(HOME_CHAT.chatId)
      const groupKey = getLineageGroupKey(folderWorkspaceKey(BOT_HOME.id))
      useAppStore.getState().toggleCollapsedGroup(groupKey)
    })
    rerender(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <BotSidebarEntry bot={BOT} home={BOT_HOME} isActive onOpen={() => {}} />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )
    // The rows leave once the fold's reveal has closed over them.
    await waitFor(() => {
      expect(container.querySelector('[data-bot-sidebar-chat="chat-home-n4"]')).toBeNull()
    })
    expect(parentRow.getAttribute('data-sidebar-active-row')).toBe('true')
    expect(parentRow.getAttribute('data-worktree-card-active')).toBeNull()
    expect(parentRow.querySelector('[data-sidebar-active-dot="true"]')).toBeNull()
  })

  it('highlights the active bot group room and yields to the parent when collapsed', () => {
    const { container, rerender } = render(
      <TooltipProvider>
        <BotGroupSidebarEntry
          group={LEGACY_GROUP}
          home={LEGACY_GROUP_HOME}
          members={[]}
          isActive
          activeRoomId="thread-voice"
          onOpen={() => {}}
          onManageMembers={() => {}}
          onDelete={() => {}}
          dragHandle={false}
        />
      </TooltipProvider>
    )

    const parentRow = container.querySelector<HTMLElement>('[data-worktree-card-surface]')!
    const threadRow = container.querySelector<HTMLElement>(
      '[data-bot-sidebar-chat="thread-voice"]'
    )!
    expect(threadRow.getAttribute('data-sidebar-active-row')).toBe('true')
    expect(threadRow.className).not.toContain('bg-sidebar-accent')
    expect(threadRow.querySelector('[data-sidebar-active-dot="true"]')).toBeNull()
    expect(parentRow.getAttribute('data-sidebar-active-row')).toBeNull()
    expect(parentRow.getAttribute('data-worktree-card-active')).toBeNull()
    expect(parentRow.querySelector('[data-sidebar-active-dot="true"]')).toBeNull()
    const parentGroupTitle = parentRow.querySelector<HTMLElement>(
      '[data-worktree-title-inline-rename]'
    )!
    expect(parentGroupTitle.className).toContain('font-semibold')
    expect(parentGroupTitle.className).toContain('text-sidebar-foreground')

    act(() => {
      const foldKey = getLineageGroupKey(folderWorkspaceKey(LEGACY_GROUP_HOME.id))
      useAppStore.getState().toggleCollapsedGroup(foldKey)
    })
    rerender(
      <TooltipProvider>
        <BotGroupSidebarEntry
          group={LEGACY_GROUP}
          home={LEGACY_GROUP_HOME}
          members={[]}
          isActive
          activeRoomId="thread-voice"
          onOpen={() => {}}
          onManageMembers={() => {}}
          onDelete={() => {}}
          dragHandle={false}
        />
      </TooltipProvider>
    )
    expect(parentRow.getAttribute('data-sidebar-active-row')).toBe('true')
    expect(parentRow.querySelector('[data-sidebar-active-dot="true"]')).not.toBeNull()
  })

  it('applies N4 + dot to UnifiedGroupRow when main chat is active and yields to active nested Discussion thread when expanded', () => {
    const origin = {
      kind: 'group' as const,
      accountId: ME_ID,
      originId: GROUP_ID,
      conversationId: GROUP_ID
    }
    const originKey = conversationOriginKey(origin)

    const { container, rerender } = render(
      <TooltipProvider>
        <UnifiedGroupRow
          group={UNIFIED_GROUP}
          accountId={ME_ID}
          localBots={[]}
          isActive
          onSelect={() => {}}
          onManageMembers={() => {}}
        />
      </TooltipProvider>
    )

    const groupRow = container.querySelector<HTMLElement>(`[data-unified-group-row="${GROUP_ID}"]`)!
    expect(groupRow.getAttribute('data-sidebar-active-row')).toBe('true')
    expect(groupRow.className).not.toContain('bg-sidebar-accent')
    expect(groupRow.querySelector('[data-sidebar-active-dot="true"]')).not.toBeNull()

    // Create and activate a child thread and expand the group tree.
    let threadId = ''
    act(() => {
      const store = useAppStore.getState()
      const created = store.createConversationThread(origin, {
        title: 'Voice V1 thread',
        activate: true
      })
      threadId = created.id
      if (!useAppStore.getState().conversationSidebarExpandedByKey[originKey]) {
        store.toggleConversationSidebarExpanded(originKey)
      }
    })
    rerender(
      <TooltipProvider>
        <UnifiedGroupRow
          group={UNIFIED_GROUP}
          accountId={ME_ID}
          localBots={[]}
          isActive
          onSelect={() => {}}
          onManageMembers={() => {}}
        />
      </TooltipProvider>
    )

    const threadRow = container.querySelector<HTMLElement>(
      `[data-conversation-thread-row="${threadId}"]`
    )!
    expect(threadRow).not.toBeNull()
    expect(threadRow.getAttribute('data-sidebar-active-row')).toBe('true')
    expect(threadRow.className).not.toContain('bg-sidebar-accent')
    expect(threadRow.querySelector('[data-sidebar-active-dot="true"]')).not.toBeNull()

    // Parent group row stays quiet while expanded child thread is active, keeping its title bold.
    expect(groupRow.getAttribute('data-sidebar-active-row')).toBeNull()
    expect(groupRow.querySelector('[data-sidebar-active-dot="true"]')).toBeNull()
    const unifiedGroupTitle = within(groupRow).getByText(UNIFIED_GROUP.title)
    expect(unifiedGroupTitle.className).toContain('font-semibold')
    expect(unifiedGroupTitle.className).toContain('text-sidebar-foreground')
  })

  it('applies borderless N4 + dot to PersonSidebarRow and yields to active nested Discussion thread when expanded', () => {
    const origin = {
      kind: 'people' as const,
      accountId: ME_ID,
      originId: PEER_ID
    }
    const originKey = conversationOriginKey(origin)

    const { container, rerender } = render(
      <TooltipProvider>
        <PersonSidebarRow
          contact={CONTACT}
          accountId={ME_ID}
          now={Date.now()}
          isActive
          onOpen={() => {}}
        />
      </TooltipProvider>
    )

    const personRow = container.querySelector<HTMLElement>(`[data-person-row="${PEER_ID}"]`)!
    expect(personRow.getAttribute('data-sidebar-active-row')).toBe('true')
    expect(personRow.getAttribute('data-worktree-card-active')).toBeNull()
    expect(personRow.querySelector('[data-sidebar-active-dot="true"]')).not.toBeNull()

    let threadId = ''
    act(() => {
      const store = useAppStore.getState()
      const created = store.createConversationThread(origin, {
        title: 'Design sync thread',
        activate: true
      })
      threadId = created.id
      if (!useAppStore.getState().conversationSidebarExpandedByKey[originKey]) {
        store.toggleConversationSidebarExpanded(originKey)
      }
    })
    rerender(
      <TooltipProvider>
        <PersonSidebarRow
          contact={CONTACT}
          accountId={ME_ID}
          now={Date.now()}
          isActive
          onOpen={() => {}}
        />
      </TooltipProvider>
    )

    const threadRow = container.querySelector<HTMLElement>(
      `[data-conversation-thread-row="${threadId}"]`
    )!
    expect(threadRow).not.toBeNull()
    expect(threadRow.getAttribute('data-sidebar-active-row')).toBe('true')
    expect(threadRow.querySelector('[data-sidebar-active-dot="true"]')).not.toBeNull()

    // Parent person row stays quiet while expanded child thread is active, keeping its title bold.
    expect(personRow.getAttribute('data-sidebar-active-row')).toBeNull()
    expect(personRow.getAttribute('data-worktree-card-active')).toBeNull()
    expect(personRow.querySelector('[data-sidebar-active-dot="true"]')).toBeNull()
    const personTitle = within(personRow).getByText(CONTACT.name)
    expect(personTitle.className).toContain('font-semibold')
    expect(personTitle.className).toContain('text-sidebar-foreground')

    // Activating an associated tab row moves N4 highlight + dot to that child and keeps parent quiet.
    act(() => {
      useAppStore.getState().attachConversationTab(
        {
          id: 'tab-n4-1',
          originKind: 'people',
          accountId: ME_ID,
          originId: PEER_ID,
          conversationId: null,
          kind: 'agent-chat',
          title: 'Follow-up run',
          worktreeId: 'folder:fw-bot-n4',
          tabId: 'agent-session:sess-n4',
          sessionId: 'sess-n4',
          agent: 'claude',
          botId: null,
          botHostId: null,
          botName: null,
          source: 'handoff',
          inheritedContext: true,
          createdAt: 1,
          updatedAt: 1
        },
        { activate: true }
      )
    })
    rerender(
      <TooltipProvider>
        <PersonSidebarRow
          contact={CONTACT}
          accountId={ME_ID}
          now={Date.now()}
          isActive
          onOpen={() => {}}
        />
      </TooltipProvider>
    )
    const tabRow = container.querySelector<HTMLElement>(
      '[data-conversation-sidebar-child="tab:tab-n4-1"]'
    )!
    expect(tabRow).not.toBeNull()
    expect(tabRow.getAttribute('data-sidebar-active-row')).toBe('true')
    expect(tabRow.className).not.toContain('bg-sidebar-accent')
    expect(tabRow.querySelector('[data-sidebar-active-dot="true"]')).not.toBeNull()
    expect(personRow.getAttribute('data-sidebar-active-row')).toBeNull()
  })
})
