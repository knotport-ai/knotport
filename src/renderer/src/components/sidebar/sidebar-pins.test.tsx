// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as BotCatalog from '@/lib/bot-catalog'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { clearPersistedSidebarPins } from '@/store/slices/ui/sidebar-pins'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotSidebarChatView } from '../../../../shared/bots/bot-sidebar-tree'
import type { Worktree } from '../../../../shared/worktree/types'
import {
  ConversationIdSchema,
  type GroupConversationView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { BotRow } from '../bots/BotRow'
import { BotSidebarChat } from '../bots/BotSidebarChatRow'
import { UnifiedGroupRow } from '../bots/UnifiedGroupRow'
import { SidebarGroupsSection } from '../bots/SidebarGroupsSection'
import { SidebarPeopleSection } from '../people/SidebarPeopleSection'
import { PeopleSourceContext, type PeopleSource } from '../people/people-source'
import type { ContactView, PeopleSnapshot } from '../people/people-view-model'

const OWNER_ID = AccountIdSchema.parse('acct_e4874ae8546e43cb89a730d57f5b614d')
const ALICE_ID = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const ZOE_ID = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const GROUP_ALPHA_ID = ConversationIdSchema.parse('cd0fb549-750c-4fb0-82f4-04b5fba19f41')
const GROUP_ZETA_ID = ConversationIdSchema.parse('cd0fb549-750c-4fb0-82f4-04b5fba19f42')

let mockGroups: readonly GroupConversationView[] = []

vi.mock('@dnd-kit/utilities', () => ({
  useCombinedRefs:
    (
      ...refs: (React.Ref<HTMLElement> | ((node: HTMLElement | null) => void) | null | undefined)[]
    ) =>
    (node: HTMLElement | null) => {
      for (const ref of refs) {
        if (typeof ref === 'function') {
          ref(node)
        } else if (ref && typeof ref === 'object' && 'current' in ref) {
          ;(ref as { current: HTMLElement | null }).current = node
        }
      }
    }
}))

vi.mock('../bots/use-unified-groups', () => ({
  useUnifiedGroups: () => ({
    accountId: OWNER_ID,
    reachable: true,
    groups: mockGroups
  })
}))

vi.mock('@/lib/bot-catalog', async (importOriginal) => {
  const actual = await importOriginal<typeof BotCatalog>()
  return {
    ...actual,
    useBots: () => [],
    useBotHomeWorkspaces: () => []
  }
})

vi.mock('@/lib/bot-group-list', () => ({
  useBotGroups: () => []
}))

const BOT: Bot = {
  id: 'ada',
  name: 'Ada',
  hostId: 'local',
  folder: 'ada',
  folderWorkspaceId: 'fw-ada',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'chat-home',
  createdAt: 1,
  updatedAt: 1
}

function makeChatView(
  chat: Partial<BotChatTreeChat> & { chatId: string }
): BotSidebarChatView<Worktree> {
  return {
    chat: {
      title: chat.chatId,
      origin: 'side',
      live: 'idle',
      lastActiveAt: 1_700_000_000_000,
      unread: false,
      closed: false,
      tab: true,
      running: [],
      runningTotal: 0,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0,
      ...chat
    },
    foldable: false,
    open: false,
    trailing: null,
    lines: [],
    workers: [],
    titles: { lines: {}, workers: {} },
    leads: {},
    paging: null,
    steps: 0
  }
}

function makeGroup(id: GroupConversationView['id'], title: string): GroupConversationView {
  return {
    id,
    kind: 'group',
    title,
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
        accountId: OWNER_ID,
        displayName: 'Owner',
        avatarUrl: null,
        role: 'owner',
        membershipState: 'active',
        lastDeliveredSequence: 0,
        lastReadSequence: 0,
        joinedAt: '2026-12-09T04:05:10Z',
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
    updatedAt: '2026-12-09T04:05:10Z'
  }
}

function makePeopleSource(contacts: readonly ContactView[]): PeopleSource {
  const snapshot: PeopleSnapshot = {
    kind: 'ready',
    connection: 'connected',
    accountId: OWNER_ID,
    myHandle: '@owner',
    contacts,
    incoming: [],
    outgoing: []
  }
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    refresh: () => {},
    findPerson: async () => null,
    sendRequest: async () => 'requested',
    answerRequest: async () => {},
    setUseMyAgents: async () => {},
    removeContact: async () => {}
  }
}

describe('Unified sidebar Pin / Unpin context menus and indicators', () => {
  beforeEach(() => {
    clearPersistedSidebarPins()
    useAppStore.setState(useAppStore.getInitialState(), true)
    mockGroups = []
    Reflect.set(window, 'api', {
      ui: { set: vi.fn().mockResolvedValue(undefined) },
      runtime: { call: () => new Promise(() => {}) }
    })
  })

  afterEach(() => {
    cleanup()
    clearPersistedSidebarPins()
    Reflect.deleteProperty(window, 'api')
  })

  it('toggles Pin / Unpin on BotRow right-click menu and renders the subtle Pinned indicator', () => {
    const { container } = render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <BotRow
            bot={BOT}
            home={makeFolderWorkspace({ id: 'fw-ada', folderPath: '/bots/ada' })}
            isActive={false}
            onOpen={() => {}}
          />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )

    expect(container.querySelector('[data-sidebar-pinned]')).toBeNull()

    fireEvent.contextMenu(screen.getByText('Ada'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin' }))
    expect(useAppStore.getState().pinnedBotIds).toEqual(['local/ada'])
    expect(container.querySelector('[data-sidebar-pinned]')).not.toBeNull()
    expect(screen.getByRole('img', { name: 'Pinned' })).toBeTruthy()

    fireEvent.contextMenu(screen.getByText('Ada'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Unpin' }))
    expect(useAppStore.getState().pinnedBotIds).toEqual([])
    expect(container.querySelector('[data-sidebar-pinned]')).toBeNull()
  })

  it('toggles Pin / Unpin on non-Home BotSidebarChatRow and omits Pin for Home chat', () => {
    const sideView = makeChatView({ chatId: 'chat-dev', title: 'dev', origin: 'side' })
    const homeView = makeChatView({ chatId: 'chat-home', title: 'Home Chat', origin: 'home' })

    const { container } = render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <BotSidebarChat
            bot={BOT}
            view={homeView}
            folded={false}
            hiding={false}
            onOlderFocus={() => {}}
            notes={new Map()}
            lineageChildrenByParentIdentity={new Map()}
            onStep={() => {}}
            onOpen={() => {}}
          />
          <BotSidebarChat
            bot={BOT}
            view={sideView}
            folded={false}
            hiding={false}
            onOlderFocus={() => {}}
            notes={new Map()}
            lineageChildrenByParentIdentity={new Map()}
            onStep={() => {}}
            onOpen={() => {}}
          />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )

    // Home chat does not offer Pin/Unpin.
    fireEvent.contextMenu(screen.getByText('Home Chat'))
    expect(screen.queryByRole('menuitem', { name: 'Pin' })).toBeNull()
    fireEvent.keyDown(document.body, { key: 'Escape' })

    // Side chat offers Pin -> toggles to Unpin and renders subtle indicator.
    const devRow = container.querySelector('[data-bot-sidebar-chat="chat-dev"]')!
    expect(devRow.querySelector('[data-sidebar-pinned]')).toBeNull()

    fireEvent.contextMenu(screen.getByText('dev'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin' }))
    expect(useAppStore.getState().pinnedBotChatIds).toEqual(['chat-dev'])
    expect(devRow.querySelector('[data-sidebar-pinned]')).not.toBeNull()

    fireEvent.contextMenu(screen.getByText('dev'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Unpin' }))
    expect(useAppStore.getState().pinnedBotChatIds).toEqual([])
    expect(devRow.querySelector('[data-sidebar-pinned]')).toBeNull()
  })

  it('pins and sorts contacts to the top in SidebarPeopleSection with the subtle indicator', () => {
    const source = makePeopleSource([
      {
        id: ALICE_ID,
        name: 'Alice',
        handle: '@alice',
        face: { kind: 'generated', seed: 'alice' },
        presence: { kind: 'offline', lastSeenAt: null },
        agentsAllowed: false
      },
      {
        id: ZOE_ID,
        name: 'Zoe',
        handle: '@zoe',
        face: { kind: 'generated', seed: 'zoe' },
        presence: { kind: 'offline', lastSeenAt: null },
        agentsAllowed: false
      }
    ])

    const { container } = render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <PeopleSourceContext.Provider value={source}>
            <SidebarPeopleSection />
          </PeopleSourceContext.Provider>
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )

    const orderBefore = [...container.querySelectorAll('[data-person-row]')].map((el) =>
      el.getAttribute('data-person-row')
    )
    expect(orderBefore).toEqual([ALICE_ID, ZOE_ID])

    fireEvent.contextMenu(screen.getByText('Zoe'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin' }))

    expect(useAppStore.getState().pinnedContactIds).toEqual([ZOE_ID])
    const rowsAfter = [...container.querySelectorAll('[data-person-row]')]
    expect(rowsAfter.map((el) => el.getAttribute('data-person-row'))).toEqual([ZOE_ID, ALICE_ID])
    expect(rowsAfter[0]?.querySelector('[data-sidebar-pinned]')).not.toBeNull()
    expect(rowsAfter[1]?.querySelector('[data-sidebar-pinned]')).toBeNull()

    fireEvent.contextMenu(screen.getByText('Zoe'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Unpin' }))
    expect(useAppStore.getState().pinnedContactIds).toEqual([])
    expect(
      [...container.querySelectorAll('[data-person-row]')].map((el) =>
        el.getAttribute('data-person-row')
      )
    ).toEqual([ALICE_ID, ZOE_ID])
  })

  it('pins and sorts groups to the top in SidebarGroupsSection and UnifiedGroupRow', () => {
    const alpha = makeGroup(GROUP_ALPHA_ID, 'Alpha Squad')
    const zeta = makeGroup(GROUP_ZETA_ID, 'Zeta Ops')
    mockGroups = [alpha, zeta]

    const { container } = render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <SidebarGroupsSection onOpenGroup={() => {}} />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )

    expect(
      [...container.querySelectorAll('[data-unified-group-row]')].map((el) =>
        el.getAttribute('data-unified-group-row')
      )
    ).toEqual([GROUP_ALPHA_ID, GROUP_ZETA_ID])

    fireEvent.contextMenu(screen.getByText('Zeta Ops'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin' }))

    expect(useAppStore.getState().pinnedGroupIds).toEqual([GROUP_ZETA_ID])
    const rowsAfter = [...container.querySelectorAll('[data-unified-group-row]')]
    expect(rowsAfter.map((el) => el.getAttribute('data-unified-group-row'))).toEqual([
      GROUP_ZETA_ID,
      GROUP_ALPHA_ID
    ])
    expect(rowsAfter[0]?.querySelector('[data-sidebar-pinned]')).not.toBeNull()
    expect(rowsAfter[1]?.querySelector('[data-sidebar-pinned]')).toBeNull()

    fireEvent.contextMenu(screen.getByText('Zeta Ops'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Unpin' }))
    expect(useAppStore.getState().pinnedGroupIds).toEqual([])
    expect(container.querySelector('[data-sidebar-pinned]')).toBeNull()
  })

  it('supports standalone UnifiedGroupRow Pin / Unpin toggle', () => {
    const alpha = makeGroup(GROUP_ALPHA_ID, 'Alpha Squad')
    const { container } = render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <UnifiedGroupRow
            group={alpha}
            accountId={OWNER_ID}
            localBots={[]}
            isActive={false}
            onSelect={() => {}}
            onManageMembers={() => {}}
          />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )

    fireEvent.contextMenu(screen.getByText('Alpha Squad'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin' }))
    expect(container.querySelector('[data-sidebar-pinned]')).not.toBeNull()
  })
})
