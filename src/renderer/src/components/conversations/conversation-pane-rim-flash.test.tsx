// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { TooltipProvider } from '@/components/ui/tooltip'
import type * as BotCatalogModule from '@/lib/bot-catalog'
import { SidebarGroupsSection } from '@/components/bots/SidebarGroupsSection'
import UnifiedGroupChatPage from '@/components/bots/UnifiedGroupChatPage'
import UnifiedGroupChatTabStrip from '@/components/bots/UnifiedGroupChatTabStrip'
import { openBotItem } from '@/components/bots/items/bot-item-open'
import ContactChatPage from '@/components/people/ContactChatPage'
import ContactChatTabStrip from '@/components/people/ContactChatTabStrip'
import { SidebarPeopleSection } from '@/components/people/SidebarPeopleSection'
import type { ContactView } from '@/components/people/people-view-model'
import {
  associatedConversationPaneKey,
  FOCUSED_PANE_FLASH_MS
} from '@/components/terminal-pane/input/focus/focused-pane-rim-flash'
import { useAppStore } from '@/store'
import {
  clearPersistedConversationAssociatedTabs,
  conversationOriginKey
} from '@/store/slices/ui/conversation-associated-tabs'
import { clearPersistedConversationThreads } from '@/store/slices/ui/conversation-threads'
import type { Bot } from '../../../../shared/bot-types'
import type { BotItem } from '../../../../shared/bots/bot-items'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import {
  BotIdSchema,
  ConversationIdSchema,
  type GroupConversationView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { ConversationHomeBody } from './ConversationHomeBody'

const ME_ID = AccountIdSchema.parse('acct_self')
const RIYA_ID = AccountIdSchema.parse('acct_riya')
const ALEX_ID = AccountIdSchema.parse('acct_alex')
const GROUP_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334455')
const GROUP_TWO_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334466')
const BOT_ID = BotIdSchema.parse('bot_nextknotport')

const RIYA_CONTACT: ContactView = {
  id: RIYA_ID,
  name: 'Riya Patel',
  handle: '@riya',
  face: { kind: 'generated', seed: 'seed-riya' },
  presence: { kind: 'online' },
  agentsAllowed: true
}

const ALEX_CONTACT: ContactView = {
  id: ALEX_ID,
  name: 'Alex Chen',
  handle: '@alex',
  face: { kind: 'generated', seed: 'seed-alex' },
  presence: { kind: 'online' },
  agentsAllowed: true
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
    botMembers: [
      {
        kind: 'bot',
        botId: BOT_ID,
        ownerAccountId: ME_ID,
        invitedByAccountId: ME_ID,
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
        joinedAt: '2026-12-08T18:00:00Z',
        leftAt: null
      }
    ],
    latestSequence: 1,
    deliveredSequence: 1,
    readSequence: 1,
    unreadCount: 0,
    needsYouCount: 0,
    lastMessage: null,
    sidebarOrder: null,
    updatedAt: '2026-12-08T18:00:00Z'
  }
}

const GROUP_ONE = makeGroup(GROUP_ID, 'C UFishAI & nextknotport')
const GROUP_TWO = makeGroup(GROUP_TWO_ID, 'Release War Room')
const TEST_BOT: Bot = makeTestBot({ id: BOT_ID, name: 'nextknotport', hostId: 'local' })

let mockPrivateModeEnabled = false

const CONTACTS: readonly ContactView[] = [RIYA_CONTACT, ALEX_CONTACT]
const GROUPS: readonly GroupConversationView[] = [GROUP_ONE, GROUP_TWO]
const BOTS: readonly Bot[] = [TEST_BOT]
const EMPTY_LIST: readonly never[] = []
const EMPTY_REQUESTS_MAP = new Map()
const NOOP = (): void => {}
const ASYNC_TRUE = async (): Promise<boolean> => true

const READY_PEOPLE_RESULT = {
  snapshot: {
    kind: 'ready' as const,
    connection: 'connected' as const,
    accountId: ME_ID,
    contacts: CONTACTS,
    incoming: EMPTY_LIST,
    outgoing: EMPTY_LIST,
    blocked: EMPTY_LIST,
    selfProfile: null
  },
  activity: {
    addPerson: { step: 'idle' as const },
    requests: EMPTY_REQUESTS_MAP
  },
  actions: {
    refresh: NOOP,
    resetAddPerson: NOOP
  }
}

const DIRECT_CHAT_RESULT = {
  conversation: null,
  messages: EMPTY_LIST,
  reachable: true,
  loadingInitial: false,
  loadingEarlier: false,
  hasMore: false,
  error: null,
  send: ASYNC_TRUE,
  inviteOwnBot: ASYNC_TRUE,
  retry: NOOP,
  discard: NOOP,
  loadEarlier: NOOP
}

const UNIFIED_GROUPS_RESULT = {
  accountId: ME_ID,
  reachable: true,
  groups: GROUPS
}

const GROUP_ONE_CHAT_RESULT = {
  group: GROUP_ONE,
  messages: EMPTY_LIST,
  loadingInitial: false,
  send: ASYNC_TRUE,
  retry: NOOP,
  discard: NOOP
}

const GROUP_TWO_CHAT_RESULT = {
  group: GROUP_TWO,
  messages: EMPTY_LIST,
  loadingInitial: false,
  send: ASYNC_TRUE,
  retry: NOOP,
  discard: NOOP
}

vi.mock('@/components/people/use-people', () => ({
  sortContacts: (contacts: readonly ContactView[]) => contacts,
  usePeople: () => READY_PEOPLE_RESULT
}))

vi.mock('@/components/people/use-direct-chat', () => ({
  useDirectChat: () => DIRECT_CHAT_RESULT
}))

vi.mock('@/components/people/private-mode/use-private-mode-chat', () => ({
  usePrivateModeChat: () => ({
    enabled: mockPrivateModeEnabled,
    peerPrivateActive: false,
    switchToPrivate: NOOP,
    headerProps: {
      enabled: mockPrivateModeEnabled,
      loading: false,
      disabled: false,
      onToggle: NOOP,
      onOpenSafetyNumber: NOOP
    },
    paneProps: {
      peerEndpointId: 'endpoint-riya',
      status: {
        supported: true,
        active: mockPrivateModeEnabled,
        trustState: 'VERIFIED' as const
      },
      safetyDialogOpen: false,
      onSafetyDialogOpenChange: NOOP
    }
  })
}))

vi.mock('@/components/people/private-mode/PrivateModeChatPane', () => ({
  PrivateModeChatPane: () => <div data-private-mode-pane="">Private mode pane</div>
}))

vi.mock('@/components/bots/use-unified-groups', () => ({
  useUnifiedGroups: () => UNIFIED_GROUPS_RESULT
}))

vi.mock('@/components/bots/use-unified-group-chat', () => ({
  useUnifiedGroupChat: (_accountId: unknown, conversationId: string) =>
    conversationId === GROUP_TWO_ID ? GROUP_TWO_CHAT_RESULT : GROUP_ONE_CHAT_RESULT
}))

vi.mock('@/lib/bot-catalog', async (importOriginal) => {
  const actual = await importOriginal<typeof BotCatalogModule>()
  return {
    ...actual,
    useBots: () => BOTS,
    useBotHomeWorkspaces: () => EMPTY_LIST
  }
})

vi.mock('@/lib/bot-group-list', () => ({
  useBotGroups: () => EMPTY_LIST
}))

const SCOPED_ITEM: BotItem = {
  uid: 'item-conv-1',
  number: 42,
  owner: { botId: BOT_ID, name: 'nextknotport' },
  title: 'Audit rim flash for Group items',
  description: null,
  doneMeans: null,
  status: 'waiting',
  chat: { id: GROUP_ID, kind: 'chat', title: 'C UFishAI & nextknotport' },
  madeBy: null,
  question: null,
  closeNote: null,
  wait: null,
  links: [],
  version: 1,
  lastEventId: 'e1',
  othersLastEventId: 'e1',
  snoozedUntil: null,
  lastActivityAt: 1_700_000_000_000,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
  closedAt: null
}

const SCOPED_ITEMS_RESULT = {
  read: {
    items: [SCOPED_ITEM],
    counts: {
      needs_you: 0,
      working: 0,
      waiting: 1,
      planned: 0,
      snoozed: 0,
      done: 0,
      canceled: 0
    },
    cursor: null,
    staleDays: null,
    seenEventId: 'e1',
    readAt: 1_700_000_000_000
  },
  failed: false,
  landed: true,
  retry: NOOP,
  readMore: async () => null
}

vi.mock('@/components/bots/items/use-bot-items', () => ({
  showBotItem: vi.fn(() => new Promise(() => {})),
  useBotChatItems: () => SCOPED_ITEMS_RESULT,
  useBotItems: () => ({ read: null })
}))

vi.mock('@/components/native-chat/NativeChatView', () => ({
  default: () => <div data-mock-native-chat="">Associated agent chat</div>
}))

const decline = async (): Promise<boolean> => false

function findPaneCardByKey(container: HTMLElement, paneKey: string): HTMLElement {
  const host = container.querySelector<HTMLElement>(`[data-conversation-pane-key="${paneKey}"]`)
  expect(host).not.toBeNull()
  const card = host!.querySelector<HTMLElement>('[data-pane-card]')
  expect(card).not.toBeNull()
  return card!
}

function PeopleAndGroupHarness(): React.JSX.Element {
  const activeView = useAppStore((s) => s.activeView)
  return (
    <TooltipProvider>
      <ConfirmationDialogContext.Provider value={decline}>
        <SidebarPeopleSection />
        <SidebarGroupsSection onOpenGroup={() => {}} />
        {activeView === 'contact-chat' ? (
          <>
            <ContactChatTabStrip />
            <ContactChatPage />
          </>
        ) : null}
        {activeView === 'group-chat' ? (
          <>
            <UnifiedGroupChatTabStrip />
            <UnifiedGroupChatPage />
          </>
        ) : null}
      </ConfirmationDialogContext.Provider>
    </TooltipProvider>
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  mockPrivateModeEnabled = false
  clearPersistedConversationAssociatedTabs()
  clearPersistedConversationThreads()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('pane-focus-rim-flash for People 1:1 DMs, Groups, tabs, and right-sidebar items', () => {
  it('flashes and restarts pane-focus-rim-flash when clicking an already-open People 1:1 DM sidebar row (including Private Mode)', () => {
    const { container } = render(<PeopleAndGroupHarness />)
    const personRow = container.querySelector<HTMLElement>(`[data-person-row="${RIYA_ID}"]`)!
    expect(personRow).not.toBeNull()

    // Initial click opens the DM without flashing.
    fireEvent.click(personRow)
    const paneKey = conversationOriginKey({ kind: 'people', accountId: ME_ID, originId: RIYA_ID })
    const paneCard = findPaneCardByKey(container, paneKey)
    expect(paneCard.classList.contains('pane-focus-rim-flash')).toBe(false)

    // Clicking the already-open Person row triggers pane-focus-rim-flash.
    fireEvent.click(personRow)
    expect(paneCard.classList.contains('pane-focus-rim-flash')).toBe(true)

    // Repeat click partway through restarts the animation and extends its 1,500ms window.
    act(() => {
      vi.advanceTimersByTime(1_000)
    })
    const removeSpy = vi.spyOn(paneCard.classList, 'remove')
    const addSpy = vi.spyOn(paneCard.classList, 'add')
    fireEvent.click(personRow)
    expect(removeSpy).toHaveBeenCalledWith('pane-focus-rim-flash')
    expect(addSpy).toHaveBeenCalledWith('pane-focus-rim-flash')

    act(() => {
      vi.advanceTimersByTime(600)
    })
    expect(paneCard.classList.contains('pane-focus-rim-flash')).toBe(true)

    act(() => {
      vi.advanceTimersByTime(FOCUSED_PANE_FLASH_MS - 600)
    })
    expect(paneCard.classList.contains('pane-focus-rim-flash')).toBe(false)

    // Private Mode renders inside the same PaneCard and flashes identically.
    mockPrivateModeEnabled = true
    cleanup()
    const privateRender = render(<PeopleAndGroupHarness />)
    expect(privateRender.container.querySelector('[data-private-mode-pane]')).not.toBeNull()
    const privatePaneCard = findPaneCardByKey(privateRender.container, paneKey)
    expect(privatePaneCard.classList.contains('pane-focus-rim-flash')).toBe(false)

    const privatePersonRow = privateRender.container.querySelector<HTMLElement>(
      `[data-person-row="${RIYA_ID}"]`
    )!
    fireEvent.click(privatePersonRow)
    expect(privatePaneCard.classList.contains('pane-focus-rim-flash')).toBe(true)
  })

  it('flashes pane-focus-rim-flash when clicking an already-open unified Group sidebar row', () => {
    const { container } = render(<PeopleAndGroupHarness />)
    const groupRow = container.querySelector<HTMLElement>(`[data-unified-group-row="${GROUP_ID}"]`)!
    expect(groupRow).not.toBeNull()

    // Initial open does not flash.
    fireEvent.click(groupRow)
    const paneKey = conversationOriginKey({ kind: 'group', accountId: ME_ID, originId: GROUP_ID })
    const paneCard = findPaneCardByKey(container, paneKey)
    expect(paneCard.classList.contains('pane-focus-rim-flash')).toBe(false)

    // Re-clicking the already-open Group flashes its PaneCard.
    fireEvent.click(groupRow)
    expect(paneCard.classList.contains('pane-focus-rim-flash')).toBe(true)

    act(() => {
      vi.advanceTimersByTime(FOCUSED_PANE_FLASH_MS)
    })
    expect(paneCard.classList.contains('pane-focus-rim-flash')).toBe(false)
  })

  it('flashes already-active People DM and Group tabs without falsely flashing when switching to an inactive tab', () => {
    const { container } = render(<PeopleAndGroupHarness />)

    // Open two People DM tabs (Riya, then Alex active).
    act(() => {
      useAppStore.getState().openContactChat({ accountId: ME_ID, personId: RIYA_ID })
      useAppStore.getState().openContactChat({ accountId: ME_ID, personId: ALEX_ID })
    })

    const riyaKey = conversationOriginKey({ kind: 'people', accountId: ME_ID, originId: RIYA_ID })
    const alexKey = conversationOriginKey({ kind: 'people', accountId: ME_ID, originId: ALEX_ID })
    const alexCard = findPaneCardByKey(container, alexKey)
    expect(alexCard.classList.contains('pane-focus-rim-flash')).toBe(false)

    // Clicking the already-active Alex tab flashes Alex's pane.
    const alexTab = container.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')!
    fireEvent.mouseDown(alexTab, { button: 0 })
    fireEvent.click(alexTab, { detail: 1 })
    expect(alexCard.classList.contains('pane-focus-rim-flash')).toBe(true)

    // Switching to inactive Riya tab (mousedown activates via Radix, followed by click) must NOT flash Riya.
    const riyaTab = container.querySelector<HTMLElement>('[role="tab"][aria-selected="false"]')!
    fireEvent.mouseDown(riyaTab, { button: 0 })
    fireEvent.click(riyaTab, { detail: 1 })
    const riyaCard = findPaneCardByKey(container, riyaKey)
    expect(riyaCard.classList.contains('pane-focus-rim-flash')).toBe(false)

    // Clicking Riya's tab again now that it is active flashes Riya's pane.
    fireEvent.mouseDown(riyaTab, { button: 0 })
    fireEvent.click(riyaTab, { detail: 1 })
    expect(riyaCard.classList.contains('pane-focus-rim-flash')).toBe(true)

    // Same for unified Group tabs.
    act(() => {
      useAppStore.getState().openGroupChat({ accountId: ME_ID, conversationId: GROUP_ID })
      useAppStore.getState().openGroupChat({ accountId: ME_ID, conversationId: GROUP_TWO_ID })
    })
    const groupTwoKey = conversationOriginKey({
      kind: 'group',
      accountId: ME_ID,
      originId: GROUP_TWO_ID
    })
    const groupTwoCard = findPaneCardByKey(container, groupTwoKey)
    expect(groupTwoCard.classList.contains('pane-focus-rim-flash')).toBe(false)

    const activeGroupTab = container.querySelector<HTMLElement>(
      '[role="tab"][aria-selected="true"]'
    )!
    fireEvent.mouseDown(activeGroupTab, { button: 0 })
    fireEvent.click(activeGroupTab, { detail: 1 })
    expect(groupTwoCard.classList.contains('pane-focus-rim-flash')).toBe(true)

    // Returning from an active Discussion thread tab to the primary People DM tab clears the thread without falsely flashing,
    // and clicking the primary tab again flashes the pane rim.
    const riyaOrigin = { kind: 'people' as const, accountId: ME_ID, originId: RIYA_ID }
    act(() => {
      useAppStore.getState().openContactChat({ accountId: ME_ID, personId: RIYA_ID })
      useAppStore.getState().openMessageDiscussion(riyaOrigin, {
        messageId: 'dm-msg-1',
        authorName: 'Riya Patel',
        snippet: 'Discuss **kordi.ai** rollout'
      })
    })
    const riyaPaneAfterThread = findPaneCardByKey(container, riyaKey)
    expect(riyaPaneAfterThread.classList.contains('pane-focus-rim-flash')).toBe(false)
    const riyaPrimaryTab = container.querySelector<HTMLElement>(`#chat-tab-${RIYA_ID}`)!
    expect(riyaPrimaryTab.getAttribute('aria-selected')).toBe('false')

    fireEvent.mouseDown(riyaPrimaryTab, { button: 0 })
    fireEvent.click(riyaPrimaryTab, { detail: 1 })
    expect(useAppStore.getState().activeConversationThreadByKey[riyaKey]).toBeNull()
    expect(riyaPrimaryTab.getAttribute('aria-selected')).toBe('true')
    expect(riyaPaneAfterThread.classList.contains('pane-focus-rim-flash')).toBe(false)

    fireEvent.mouseDown(riyaPrimaryTab, { button: 0 })
    fireEvent.click(riyaPrimaryTab, { detail: 1 })
    expect(riyaPaneAfterThread.classList.contains('pane-focus-rim-flash')).toBe(true)
  })

  it('flashes already-open associated sub-chat and thread child rows under People and Groups', () => {
    const { container } = render(<PeopleAndGroupHarness />)
    const groupOrigin = {
      kind: 'group' as const,
      accountId: ME_ID,
      originId: GROUP_ID,
      conversationId: GROUP_ID
    }
    const groupKey = conversationOriginKey(groupOrigin)

    let threadId = ''
    act(() => {
      useAppStore.getState().openGroupChat({ accountId: ME_ID, conversationId: GROUP_ID })
      const thread = useAppStore.getState().createConversationThread(groupOrigin, {
        title: 'Release notes thread',
        activate: true
      })
      threadId = thread.id
      useAppStore.getState().attachConversationTab(
        {
          id: 'assoc-subchat-1',
          originKind: 'group',
          accountId: ME_ID,
          originId: GROUP_ID,
          conversationId: GROUP_ID,
          kind: 'agent-chat',
          title: 'Sub-chat investigation',
          worktreeId: 'folder:fw-1',
          tabId: 'agent-session:sess-1',
          sessionId: 'sess-1',
          agent: 'claude',
          botId: BOT_ID,
          botHostId: 'local',
          botName: 'nextknotport',
          source: 'handoff',
          inheritedContext: true,
          createdAt: 1_000,
          updatedAt: 1_000
        },
        { activate: false }
      )
      useAppStore.getState().toggleConversationSidebarExpanded(groupKey, true)
    })

    // Thread is currently active; clicking its sidebar row flashes the Group pane.
    const threadRow = container.querySelector<HTMLElement>(
      `[data-conversation-thread-row="${threadId}"]`
    )!
    expect(threadRow).not.toBeNull()
    const groupCard = findPaneCardByKey(container, groupKey)
    expect(groupCard.classList.contains('pane-focus-rim-flash')).toBe(false)
    fireEvent.click(threadRow)
    expect(groupCard.classList.contains('pane-focus-rim-flash')).toBe(true)

    // Clicking the inactive associated sub-chat switches to it without flashing.
    const assocRow = container.querySelector<HTMLElement>(
      '[data-conversation-sidebar-child="tab:assoc-subchat-1"]'
    )!
    expect(assocRow).not.toBeNull()
    fireEvent.click(assocRow)
    const assocCard = findPaneCardByKey(container, associatedConversationPaneKey('assoc-subchat-1'))
    expect(assocCard.classList.contains('pane-focus-rim-flash')).toBe(false)

    // Clicking the already-active associated sub-chat row flashes ConversationAssociatedTabPane.
    fireEvent.click(assocRow)
    expect(assocCard.classList.contains('pane-focus-rim-flash')).toBe(true)

    // Clicking the already-active associated tab in the top tab strip also restarts the flash.
    act(() => {
      vi.advanceTimersByTime(FOCUSED_PANE_FLASH_MS)
    })
    expect(assocCard.classList.contains('pane-focus-rim-flash')).toBe(false)
    const activeAssocTab = container.querySelector<HTMLElement>(
      '[role="tab"][aria-selected="true"]'
    )!
    fireEvent.mouseDown(activeAssocTab, { button: 0 })
    fireEvent.click(activeAssocTab, { detail: 1 })
    expect(assocCard.classList.contains('pane-focus-rim-flash')).toBe(true)
  })

  it('consumes pending rim flash when jumping to a People DM or Group with flashPane: true', () => {
    const { container } = render(<PeopleAndGroupHarness />)

    act(() => {
      useAppStore
        .getState()
        .openContactChat({ accountId: ME_ID, personId: RIYA_ID }, { flashPane: true })
    })
    const riyaCard = findPaneCardByKey(
      container,
      conversationOriginKey({ kind: 'people', accountId: ME_ID, originId: RIYA_ID })
    )
    expect(riyaCard.classList.contains('pane-focus-rim-flash')).toBe(true)

    act(() => {
      useAppStore
        .getState()
        .openGroupChat({ accountId: ME_ID, conversationId: GROUP_ID }, { flashPane: true })
    })
    const groupCard = findPaneCardByKey(
      container,
      conversationOriginKey({ kind: 'group', accountId: ME_ID, originId: GROUP_ID })
    )
    expect(groupCard.classList.contains('pane-focus-rim-flash')).toBe(true)
  })

  it.each([
    ['opens and flashes an authorized Item detail pane', GROUP_ONE.botMembers],
    ['denies an Item detail pane without verified Bot membership', undefined]
  ] as const)('%s', (_name, botMembers) => {
    useAppStore.setState({
      activeView: 'group-chat',
      activeGroupChat: { accountId: ME_ID, conversationId: GROUP_ID },
      rightSidebarOpen: true,
      rightSidebarTab: 'bot-activity'
    })

    const { container } = render(
      <TooltipProvider>
        <ConversationHomeBody
          tabScopeKey={`group:${ME_ID}:${GROUP_ID}`}
          scopeKind="group"
          scopeId={GROUP_ID}
          conversationId={GROUP_ID}
          accountId={ME_ID}
          title={GROUP_ONE.title}
          subtitle="1 person · 1 bot"
          avatar={<div />}
          memberBots={[TEST_BOT]}
          botMembers={botMembers}
          allBots={[TEST_BOT]}
          resolvePersonName={() => 'You'}
          personOf={() => ({ name: 'You', avatarUrl: null })}
          resolveBotName={() => TEST_BOT.name}
        />
      </TooltipProvider>
    )

    expect(container.querySelector('[data-conversation-home-panel]')).not.toBeNull()

    // First openBotItem opens the item inside ConversationHomeBody and consumes the pending rim flash.
    act(() => {
      openBotItem(TEST_BOT, SCOPED_ITEM.uid)
    })
    const itemPane = container.querySelector<HTMLElement>(
      `[data-bot-item-pane-uid="${SCOPED_ITEM.uid}"]`
    )
    if (!botMembers) {
      expect(itemPane).toBeNull()
      return
    }
    expect(itemPane).not.toBeNull()
    expect(itemPane!.classList.contains('pane-focus-rim-flash')).toBe(true)

    act(() => {
      vi.advanceTimersByTime(FOCUSED_PANE_FLASH_MS)
    })
    expect(itemPane!.classList.contains('pane-focus-rim-flash')).toBe(false)

    // Repeat openBotItem while the item detail pane is already open triggers pane-focus-rim-flash again.
    act(() => {
      openBotItem(TEST_BOT, SCOPED_ITEM.uid)
    })
    expect(itemPane!.classList.contains('pane-focus-rim-flash')).toBe(true)
  })
})
