// @vitest-environment happy-dom
// The Chats icon, its badge and the sidebar's three chat sections together, on their real stores: every
// message the badge counts is one a press opens.
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MessageUnreadSync } from '@/attention/unread/MessageUnreadSync'
import { resetUnreadChatJumpForTests } from '@/attention/unread/jump-to-unread-chat'
import {
  resetMessageCountsForTests,
  selectUnreadMessageTotal,
  selectUnreadTargets,
  useMessageCounts
} from '@/attention/unread/message-counts'
import { stubBots } from '@/component-fixtures/fixture-bots'
import { FixturePeople, readySnapshot } from '@/component-fixtures/fixture-people'
import { SidebarBotsSection } from '@/components/bots/SidebarBotsSection'
import { SidebarGroupsSection } from '@/components/bots/SidebarGroupsSection'
import { chat } from '@/components/bots/bot-sidebar-entry-fixture'
import type * as botSessionOpen from '@/components/bots/bot-session-open'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { SidebarPeopleSection } from '@/components/people/SidebarPeopleSection'
import { resetChatClientStoreForTest } from '@/components/people/chat-client-store'
import { createBenchChatApi } from '@/components/people/conversation-transcript-memory-bench-api'
import {
  BENCH_ME_ID,
  buildBenchDataset
} from '@/components/people/conversation-transcript-memory-bench-data'
import { TooltipProvider } from '@/components/ui/tooltip'
import type * as sidebarReveal from '@/components/sidebar/worktree-list/navigation/worktree-sidebar-reveal'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { emptyChatTopics, type ChatTopics } from '../../../../shared/bots/bot-chat-topics'
import {
  BOTS_GROUP_KEY,
  GROUPS_GROUP_KEY,
  PEOPLE_GROUP_KEY,
  getLineageGroupKey
} from '../../../../shared/sidebar-list/sections/group-keys'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { AppRail } from './AppRail'

const seen = vi.hoisted(() => ({
  session: vi.fn(),
  reveal: vi.fn((_list: HTMLElement, _row: Element, _behavior: ScrollBehavior) => true)
}))
vi.mock('@/components/bots/bot-session-open', async (importOriginal) => ({
  ...(await importOriginal<typeof botSessionOpen>()),
  openBotSession: seen.session
}))
vi.mock(
  '@/components/sidebar/worktree-list/navigation/worktree-sidebar-reveal',
  async (importOriginal) => ({
    ...(await importOriginal<typeof sidebarReveal>()),
    revealElementInScrollContainer: seen.reveal
  })
)

const SECTIONS = [PEOPLE_GROUP_KEY, GROUPS_GROUP_KEY, BOTS_GROUP_KEY]
const unread = (id: string, extra: Partial<BotChatTreeChat> = {}): BotChatTreeChat =>
  chat(id, id, 'side', {}, { unread: true, turnDone: { paneKey: id, at: 1 }, ...extra })

let runs = 0

function renderChats({
  person = 0,
  group = 0,
  chats = [],
  topics = emptyChatTopics()
}: {
  person?: number
  group?: number
  chats?: BotChatTreeChat[]
  topics?: ChatTopics
}) {
  const [data] = buildBenchDataset(2, 1)
  data!.directConversation = { ...data!.directConversation, unreadCount: person }
  data!.groupConversation = { ...data!.groupConversation, unreadCount: group }
  resetChatClientStoreForTest()
  Reflect.set(window, 'api', {
    ui: { set: async () => {} },
    chat: createBenchChatApi([data!]).api
  })
  const id = `jump-${++runs}`
  const bot = makeTestBot({ id, name: 'Builder', folderWorkspaceId: id })
  stubBots([bot], undefined, {
    results: {
      'bots.chatTree': { chats, workspaceChats: {} },
      'bots.chats.group.list': topics
    }
  })
  const foldKey = getLineageGroupKey(folderWorkspaceKey(id))
  useAppStore.setState({
    folderWorkspaces: [makeFolderWorkspace({ id, name: bot.name })],
    collapsedGroups: new Set([...SECTIONS, foldKey]),
    sidebarOpen: true,
    activeView: 'terminal'
  })
  const people = readySnapshot([data!.contact])
  if (people.kind !== 'ready') {
    throw new Error('missing people')
  }
  const { container } = render(
    <FixturePeople snapshot={{ ...people, accountId: BENCH_ME_ID }}>
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <MessageUnreadSync />
          <AppRail listVisible />
          <SidebarPeopleSection />
          <SidebarGroupsSection onOpenGroup={() => {}} />
          <SidebarBotsSection onOpenBot={() => {}} />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    </FixturePeople>
  )
  const icon = container.querySelector<HTMLElement>('[data-app-rail-item="workspaces"]')!
  return {
    bot,
    container,
    foldKey,
    personId: data!.contact.id,
    groupId: data!.groupConversation.id,
    badge: () => icon.querySelector('[data-unread-message-pill]')?.textContent ?? '',
    press: (detail = 1) => fireEvent.click(icon, { detail })
  }
}

const revealed = (attribute: string, id: string): boolean =>
  seen.reveal.mock.calls.some(
    ([, row, behavior]) => row.getAttribute(attribute) === id && behavior === 'smooth'
  )
const folded = (key: string): boolean => useAppStore.getState().collapsedGroups.has(key)

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
  resetUnreadChatJumpForTests()
  resetMessageCountsForTests()
  resetChatClientStoreForTest()
  useAppStore.setState(useAppStore.getInitialState(), true)
  Reflect.deleteProperty(window, 'api')
})

it('counts exactly the messages of the conversations it can open', async () => {
  const { badge } = renderChats({
    person: 2,
    group: 3,
    chats: [
      unread('side'),
      unread('finished-run', { origin: 'automation' }),
      unread('closed', { closed: true })
    ]
  })
  await waitFor(() => expect(badge()).toBe('6'))
  const targets = selectUnreadTargets(useMessageCounts.getState())
  expect(targets.map(({ kind, count }) => [kind, count])).toEqual([
    ['person', 2],
    ['group', 3],
    ['bot', 1]
  ])
  expect(selectUnreadMessageTotal(useMessageCounts.getState())).toBe(6)
})

it('opens an unread person from a folded People section and scrolls to their row', async () => {
  const { badge, press, personId } = renderChats({ person: 1 })
  await waitFor(() => expect(badge()).toBe('1'))
  act(() => useAppStore.setState({ sidebarOpen: false }))
  press()
  const state = useAppStore.getState()
  expect(state.activeView).toBe('contact-chat')
  expect(state.activeContactChat).toMatchObject({ accountId: BENCH_ME_ID, personId })
  expect(state.sidebarOpen).toBe(true)
  expect(folded(PEOPLE_GROUP_KEY)).toBe(false)
  expect(folded(GROUPS_GROUP_KEY)).toBe(true)
  await waitFor(() => expect(revealed('data-person-row', personId)).toBe(true), { timeout: 3000 })
})

it('opens an unread group from a folded Groups section and scrolls to its row', async () => {
  const { badge, press, groupId } = renderChats({ group: 1 })
  await waitFor(() => expect(badge()).toBe('1'))
  press()
  const state = useAppStore.getState()
  expect(state.activeView).toBe('group-chat')
  expect(state.activeGroupChat).toMatchObject({ conversationId: groupId })
  expect(folded(GROUPS_GROUP_KEY)).toBe(false)
  await waitFor(() => expect(revealed('data-unified-group-row', groupId)).toBe(true), {
    timeout: 3000
  })
})

it('opens an unread bot chat through its folded section, bot and topic group, and scrolls to its row', async () => {
  const { badge, press, bot, foldKey, container } = renderChats({
    chats: [unread('named')],
    topics: {
      ...emptyChatTopics(),
      viewMode: 'topic',
      groups: [{ id: 'launch', name: 'Launch', order: 0, collapsed: true, nameLocked: false }],
      assignments: { named: { groupId: 'launch', order: 0, source: 'manual', locked: true } }
    }
  })
  await waitFor(() => expect(badge()).toBe('1'))
  press()
  expect(folded(BOTS_GROUP_KEY)).toBe(false)
  expect(folded(foldKey)).toBe(false)
  expect(seen.session).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ id: bot.id }),
    'named'
  )
  await waitFor(() =>
    expect(container.querySelector('[data-bot-sidebar-chat="named"]')).toBeTruthy()
  )
  await waitFor(() => expect(revealed('data-bot-sidebar-chat', 'named')).toBe(true), {
    timeout: 3000
  })
})

it('keeps a bot whose only news is a chat reply listed and marked in the folded Bots header', async () => {
  const { badge, container } = renderChats({ chats: [unread('side')] })
  const { botSidebarView } = useAppStore.getState()
  act(() => useAppStore.setState({ botSidebarView: { ...botSidebarView, hideSleepingBots: true } }))
  await waitFor(() => expect(badge()).toBe('1'))
  expect(container.querySelector('[aria-label*="1 bots, 0 need you, 1 unread"]')).toBeTruthy()
})

it('opens the history an unread former Home sits in', async () => {
  const { badge, press, container } = renderChats({
    chats: [
      chat('home', 'Home Chat', 'home', {}),
      unread('old-home', { origin: 'home', formerHomeAt: 5 })
    ]
  })
  await waitFor(() => expect(badge()).toBe('1'))
  press()
  await waitFor(() =>
    expect(container.querySelector('[data-bot-sidebar-chat="old-home"]')).toBeTruthy()
  )
})

it('goes round every unread conversation before repeating one', async () => {
  const { badge, press } = renderChats({
    person: 1,
    group: 1,
    chats: [unread('first'), unread('second')]
  })
  await waitFor(() => expect(badge()).toBe('4'))
  press()
  expect(useAppStore.getState().activeView).toBe('contact-chat')
  press()
  expect(useAppStore.getState().activeView).toBe('group-chat')
  press()
  press()
  expect(seen.session.mock.calls.map(([, id]) => id).toSorted()).toEqual(['first', 'second'])
  press()
  expect(useAppStore.getState().activeView).toBe('contact-chat')
})

it('returns to the list from a page without jumping, then jumps on the next press', async () => {
  const { badge, press } = renderChats({ person: 1 })
  await waitFor(() => expect(badge()).toBe('1'))
  act(() => useAppStore.setState({ activeView: 'tasks' }))
  press()
  expect(useAppStore.getState().activeView).toBe('terminal')
  expect(useAppStore.getState().activeContactChat).toBeNull()
  expect(useAppStore.getState().sidebarOpen).toBe(true)
  press()
  expect(useAppStore.getState().activeView).toBe('contact-chat')
})

it('folds and shows the list as before when nothing is unread', async () => {
  const { badge, press } = renderChats({ chats: [chat('read', 'Read', 'side', {})] })
  await act(async () => {})
  expect(badge()).toBe('')
  press()
  expect(useAppStore.getState().sidebarOpen).toBe(false)
  press()
  expect(useAppStore.getState().sidebarOpen).toBe(true)
  expect(seen.session).not.toHaveBeenCalled()
})

it('keeps the list open when a double-click reads the last unread between its clicks', async () => {
  const { badge, press } = renderChats({ person: 1 })
  await waitFor(() => expect(badge()).toBe('1'))
  press(1)
  act(() => resetMessageCountsForTests())
  press(2)
  expect(useAppStore.getState().activeView).toBe('contact-chat')
  expect(useAppStore.getState().sidebarOpen).toBe(true)
  press(1)
  expect(useAppStore.getState().activeView).toBe('terminal')
})
