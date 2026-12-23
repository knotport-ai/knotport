// @vitest-environment happy-dom
// Exercise the inbox, native unread count and both rail badges together over the real projection.
import React, { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { acceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import { makeUnifiedTab } from '@/store/slices/tabs/tab-group.test-fixture'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import { UnreadDockBadgeSync } from '@/attention/unread/UnreadDockBadgeSync'
import { publishUnreadTargets, resetMessageCountsForTests } from '@/attention/unread/message-counts'
import { unreadTargetsOf } from '@/attention/unread/unread-target-fixture'
import { ActivityRailButton } from '@/components/app-rail/ActivityRailButton'
import { AppRail } from '@/components/app-rail/AppRail'
import { MessageUnreadSync } from '@/attention/unread/MessageUnreadSync'
import { resetChatClientStoreForTest } from '@/components/people/chat-client-store'
import { createBenchChatApi } from '@/components/people/conversation-transcript-memory-bench-api'
import {
  BENCH_ME_ID,
  buildBenchDataset
} from '@/components/people/conversation-transcript-memory-bench-data'
import { useConversationReadCursor } from '@/components/people/direct-chat-state'
import { useWindowForegroundFocused } from '@/components/people/use-window-foreground-focused'
import { useChatStoreSelection } from '@/components/people/use-chat-store-selection'
import type { ChatApi } from '../../../../../preload/api/chat/chat-api'
import { FixtureNearby, lane, MAYA, nearbySnapshot } from '@/component-fixtures/fixture-nearby'
import { stubBots } from '@/component-fixtures/fixture-bots'
import { PeopleSourceContext, type PeopleSource } from '@/components/people/people-source'
import type { ContactRequestView, PeopleSnapshot } from '@/components/people/people-view-model'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import type { Bot } from '../../../../../shared/bot-types'
import { botItemActivityMarkKey } from '../../../../../shared/bots/bot-item-activity-marks'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import { AccountIdSchema, ContactRequestIdSchema } from '../../../../../shared/conversations/people'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../../shared/folder-workspaces/folder-workspace-types'
import { createGlobalSettingsFixture } from '../../../../../shared/settings/global-settings-test-fixture'
import {
  makeRepo,
  makeStatusEntry,
  makeTerminalTab,
  makeWorktree,
  paneKeyForTab
} from '../threads/activity-thread-projection.test-fixture'
import ActivityInbox from './ActivityInbox'
import { ActivityUnreadProjectionHost } from './ActivityUnreadProjectionHost'
import {
  resetActivityUnreadProjectionForTest,
  useActivityUnreadProjection
} from './activity-unread-projection'

const approvals = vi.hoisted((): { list: { status: 'pending' }[] } => ({ list: [] }))
vi.mock('@/components/bots/items/SharedTaskRequests', () => ({
  usePendingConnectorApprovals: () => approvals.list,
  SharedTaskRequests: () => null
}))
const items = vi.hoisted(
  (): { read: { items: BotItem[]; counts: object; seenEventId: string } | null } => ({ read: null })
)
vi.mock('@/components/bots/items/use-bot-items', () => ({
  useBotItems: () => ({
    read: items.read,
    state: 'ready',
    retry: () => {},
    refreshFailed: false,
    landed: true,
    pending: false
  }),
  // The mocked read is the current one: marks may be pruned against it.
  isBotItemsReadCurrent: () => true
}))
vi.mock('@/lib/window-activity/use-now', () => ({
  useNow: () => Date.now()
}))

const NOW = Date.now()
const REPO = 'repo-local'
const WT_A = 'repo-local::/wt/a'
const WT_ARCHIVED = 'repo-local::/wt/archived'
const WT_DELETED = 'repo-local::/wt/deleted'
const FOLDER_ID = 'folder-bot'
const BOT_WT = `folder:${FOLDER_ID}`
const PANE_A = paneKeyForTab('tab-a', 1)
const PANE_B = paneKeyForTab('tab-b', 2)
const PANE_BOT = paneKeyForTab('tab-bot', 3)
const PANE_CHILD = paneKeyForTab('tab-child', 4)
const PANE_ARCHIVED = paneKeyForTab('tab-archived', 5)
const PANE_DELETED = paneKeyForTab('tab-deleted', 6)

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the inbox reads only the bot's identity, home folder and name.
const BOT = {
  id: 'bot-1',
  hostId: LOCAL_EXECUTION_HOST_ID,
  name: 'Triage',
  agent: 'claude',
  folderWorkspaceId: FOLDER_ID,
  members: [],
  chatSessionId: null
} as unknown as Bot

const FOLDER: FolderWorkspace = {
  id: FOLDER_ID,
  projectGroupId: 'group-1',
  folderPath: '/folders/triage',
  name: 'Triage',
  linkedTask: null,
  comment: '',
  isArchived: false,
  isUnread: false,
  isPinned: false,
  sortOrder: 0,
  createdAt: NOW - 50_000,
  updatedAt: NOW - 10_000,
  lastActivityAt: NOW - 10_000,
  executionHostId: LOCAL_EXECUTION_HOST_ID
}

/** A finished turn, unread until acknowledged. */
function done(
  paneKey: string,
  tabId: string,
  worktreeId: string,
  overrides: Partial<AgentStatusEntry> = {}
): [string, AgentStatusEntry] {
  return [
    paneKey,
    makeStatusEntry(paneKey, {
      tabId,
      worktreeId,
      state: 'done',
      updatedAt: NOW - 1_000,
      stateStartedAt: NOW - 2_000,
      stateHistory: [
        {
          state: 'done',
          prompt: `turn in ${tabId}`,
          startedAt: NOW - 2_000,
          observedAt: NOW - 1_000
        }
      ],
      ...overrides
    })
  ]
}

function tab(id: string, worktreeId: string) {
  return {
    terminal: makeTerminalTab(id, worktreeId, `claude ${id}`),
    unified: makeUnifiedTab({
      id: `ut-${id}`,
      entityId: id,
      worktreeId,
      groupId: `g-${id}`,
      label: `claude ${id}`,
      executionHostId: LOCAL_EXECUTION_HOST_ID
    })
  }
}

function seed(statuses: [string, AgentStatusEntry][]): void {
  // A deleted workspace takes its tabs with it; only a persisted status may still name it.
  const tabs = {
    [WT_A]: [tab('tab-a', WT_A), tab('tab-b', WT_A), tab('tab-child', WT_A)],
    [WT_ARCHIVED]: [tab('tab-archived', WT_ARCHIVED)],
    [BOT_WT]: [tab('tab-bot', BOT_WT)]
  }
  const settings = createGlobalSettingsFixture()
  useAppStore.setState({
    settings: {
      ...settings,
      notifications: { ...settings.notifications, dockUnreadBadge: true }
    },
    repos: [makeRepo(REPO, 'Local Repo', LOCAL_EXECUTION_HOST_ID)],
    worktreesByRepo: {
      [REPO]: [
        makeWorktree(WT_A, REPO, 'alpha', { hostId: LOCAL_EXECUTION_HOST_ID }),
        makeWorktree(WT_ARCHIVED, REPO, 'archived', {
          hostId: LOCAL_EXECUTION_HOST_ID,
          isArchived: true
        })
      ]
    },
    folderWorkspaces: [FOLDER],
    tabsByWorktree: Object.fromEntries(
      Object.entries(tabs).map(([id, list]) => [id, list.map((entry) => entry.terminal)])
    ),
    unifiedTabsByWorktree: Object.fromEntries(
      Object.entries(tabs).map(([id, list]) => [id, list.map((entry) => entry.unified)])
    ),
    ptyIdsByTabId: Object.fromEntries(
      Object.values(tabs)
        .flat()
        .map((entry) => [entry.terminal.id, [`pty-${entry.terminal.id}`]])
    ),
    agentStatusByPaneKey: acceptedAgentStatuses(statuses),
    acknowledgedAgentsByPaneKey: {},
    activityClearedAtByPaneKey: {},
    manuallyUnreadTurnsByPaneKey: {},
    migrationUnsupportedByPtyId: {},
    botItemActivityMarks: {},
    unreadAgentCompletionPanes: {}
  })
}

function friendRequest(id: string): ContactRequestView {
  return {
    id: ContactRequestIdSchema.parse(id),
    direction: 'incoming',
    person: {
      id: AccountIdSchema.parse(`acct_${id}`),
      name: 'Sam York',
      handle: '@samyork',
      face: { kind: 'generated', seed: id }
    },
    note: null,
    sentAt: NOW - 5_000
  }
}

function peopleSource(accountId: string, incoming: readonly ContactRequestView[]): PeopleSource {
  const snapshot: PeopleSnapshot = {
    kind: 'ready',
    connection: 'connected',
    accountId: AccountIdSchema.parse(accountId),
    myHandle: '@me',
    contacts: [],
    incoming,
    outgoing: []
  }
  return {
    subscribe: () => () => {},
    getSnapshot: () => snapshot,
    refresh: () => {},
    findPerson: async () => null,
    sendRequest: async () => 'requested',
    answerRequest: async () => {},
    setUseMyAgents: async () => {},
    removeContact: async () => {}
  }
}

const NO_PEOPLE = peopleSource('acct_me', [])

function Surfaces({
  people = NO_PEOPLE,
  nearby = nearbySnapshot(),
  withChat = false,
  children
}: {
  people?: PeopleSource
  nearby?: ReturnType<typeof nearbySnapshot>
  withChat?: boolean
  children?: React.ReactNode
}): React.JSX.Element {
  const [countTarget, setCountTarget] = useState<HTMLElement | null>(null)
  const [actionsTarget, setActionsTarget] = useState<HTMLElement | null>(null)
  return (
    <TooltipProvider>
      <PeopleSourceContext.Provider value={people}>
        <FixtureNearby snapshot={nearby}>
          <ActivityUnreadProjectionHost />
          <UnreadDockBadgeSync />
          {withChat ? (
            <>
              <MessageUnreadSync />
              <AppRail listVisible />
            </>
          ) : (
            <ActivityRailButton tabStop />
          )}
          {children}
          <div data-testid="count" ref={setCountTarget} />
          <div data-testid="actions" ref={setActionsTarget} />
          <ActivityInbox
            readFilter="unread"
            setReadFilter={() => {}}
            countTarget={countTarget}
            actionsTarget={actionsTarget}
          />
        </FixtureNearby>
      </PeopleSourceContext.Provider>
    </TooltipProvider>
  )
}

let setBadge: ReturnType<typeof vi.fn>
let catalogAt = NOW

/**
 * The local host's bot list and Needs you counts, as a list read would publish them; `othersLast` is each
 * counted bot's newest event by someone else, which a host too old to say leaves out (its items are to-dos).
 */
function publishCatalog(
  bots: readonly Bot[],
  needsYou: Readonly<Record<string, number>> = {},
  othersLast: Readonly<Record<string, number>> = {}
): void {
  catalogAt += 1
  publishBots(bots, {
    threadReplies: false,
    webhooks: undefined,
    needsYou,
    needsYouOthersLast: othersLast,
    needsYouAt: catalogAt
  })
}

/** The inbox and native badges report unread activity. The rail bell reports pending agent needs. */
async function expectEverySurface(
  count: number,
  approvalCards = 0,
  messages = 0,
  needsYou = 0
): Promise<void> {
  await waitFor(() => {
    expect(useActivityUnreadProjection.getState().count).toBe(count)
    const bell = screen.getByRole('button', {
      name: needsYou > 0 ? `Activity, ${needsYou} awaiting action` : 'Activity'
    })
    const pill = bell.querySelector('[data-unread-message-pill]')
    expect(pill?.textContent ?? null).toBe(needsYou > 0 ? String(needsYou) : null)
    expect(setBadge).toHaveBeenLastCalledWith(count + messages, true)
    const rows = screen.queryAllByRole('listitem')
    expect(rows).toHaveLength(count - approvalCards)
    const status = within(screen.getByTestId('count')).queryByRole('status')
    if (count === 0) {
      expect(screen.getByText('You’re all caught up')).toBeTruthy()
      return
    }
    expect(screen.queryByText('You’re all caught up')).toBeNull()
    expect(status?.textContent?.trim()).toBe(count === 1 ? '1 item' : `${count} items`)
  })
}

function markAllRead(): HTMLButtonElement {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the header renders one button under this label.
  return screen.getByRole('button', { name: 'Mark all read' }) as HTMLButtonElement
}

beforeEach(() => {
  setBadge = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('api', {
    app: { setUnreadDockBadgeCount: setBadge },
    ui: { set: vi.fn().mockResolvedValue(undefined) }
  })
  approvals.list = []
  items.read = null
  publishCatalog([])
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetChatClientStoreForTest()
  resetActivityUnreadProjectionForTest()
  resetMessageCountsForTests()
  localStorage.clear()
})

it.each(['tasks', 'contact-chat'] as const)(
  'counts DMs and group mentions only on Chat while %s is open, and clears on focused reads',
  async (activeView) => {
    seed([])
    stubBots([])
    const [data, other] = buildBenchDataset(4, 2)
    if (!data || !other) {
      throw new Error('Expected two test contacts')
    }
    const group = data.groupConversation
    const direct = data.directConversation
    const { api, setAgentRuns } = createBenchChatApi([data, other])
    const people = peopleSource(BENCH_ME_ID, [])
    const snapshot = people.getSnapshot()
    if (snapshot.kind !== 'ready') {
      throw new Error('Expected test contacts')
    }
    const contacts = { ...snapshot, contacts: [data.contact, other.contact] }
    people.getSnapshot = () => contacts
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    useAppStore.setState({
      activeView,
      activeContactChat: { accountId: BENCH_ME_ID, personId: other.contact.id }
    })
    api.markRead = vi.fn<ChatApi['markRead']>(async ({ conversationId, sequence }) => {
      const receipt = { readSequence: sequence, unreadCount: 0 }
      if (conversationId === group.id) {
        data.groupConversation = { ...data.groupConversation, ...receipt }
      } else {
        data.directConversation = { ...data.directConversation, ...receipt }
      }
      setAgentRuns(conversationId, [])
      return { ok: true as const, value: undefined }
    })
    Reflect.set(window.api, 'chat', api)

    function ViewedChat({ conversationId }: { conversationId: typeof group.id | null }): null {
      const { summary } = useChatStoreSelection((chat) => ({
        summary:
          chat.status === 'ready' && conversationId
            ? ([...Object.values(chat.conversationsByPeer), ...(chat.groups ?? [])].find(
                (conversation) => conversation?.id === conversationId
              ) ?? null)
            : null
      }))
      const focused = useWindowForegroundFocused()
      useConversationReadCursor(api, conversationId, focused, summary)
      return null
    }

    const markIncoming = (conversation: typeof group | typeof direct): void => {
      const isGroup = 'kind' in conversation
      const message = (isGroup ? data.groupMessages : data.directMessages).at(-1)!
      const update = {
        readSequence: message.serverSeq! - 1,
        unreadCount: 1,
        lastMessage: message
      }
      if (isGroup) {
        data.groupConversation = { ...conversation, ...update }
      } else {
        data.directConversation = { ...conversation, ...update }
      }
      act(() => setAgentRuns(conversation.id, []))
    }

    const view = render(
      <Surfaces people={people} withChat>
        <ViewedChat conversationId={null} />
      </Surfaces>
    )
    await expectEverySurface(0)
    const chatButton = screen.getByRole('button', { name: 'Chat' })
    const chatIcon = chatButton.querySelector('svg')
    const bellIcon = screen.getByRole('button', { name: 'Activity' }).querySelector('svg')
    const pill = () => chatButton.querySelector('[data-unread-message-pill]')

    markIncoming(direct)
    await expectEverySurface(0, 0, 1)
    expect(pill()?.textContent).toBe('1')

    data.groupMessages.at(-1)!.mentions = [
      { kind: 'person', accountId: BENCH_ME_ID, label: 'Ava Moss' }
    ]
    markIncoming(group)
    await expectEverySurface(0, 0, 2)
    expect(pill()?.textContent).toBe('2')
    expect(screen.getByRole('button', { name: 'Activity' }).querySelector('svg')).toBe(bellIcon)
    expect(chatButton.querySelector('svg')).toBe(chatIcon)
    expect(pill()?.classList.contains('absolute')).toBe(true)

    hasFocus.mockReturnValue(false)
    act(() => window.dispatchEvent(new Event('blur')))
    act(() =>
      useAppStore.getState().openGroupChat({ accountId: BENCH_ME_ID, conversationId: group.id })
    )
    view.rerender(
      <Surfaces people={people} withChat>
        <ViewedChat conversationId={group.id} />
      </Surfaces>
    )
    expect(api.markRead).not.toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: group.id })
    )
    hasFocus.mockReturnValue(true)
    act(() => window.dispatchEvent(new Event('focus')))
    await expectEverySurface(0, 0, 1)
    expect(pill()?.textContent).toBe('1')

    act(() =>
      useAppStore.getState().openContactChat({ accountId: BENCH_ME_ID, personId: data.contact.id })
    )
    view.rerender(
      <Surfaces people={people} withChat>
        <ViewedChat conversationId={direct.id} />
      </Surfaces>
    )
    await expectEverySurface(0)
    expect(pill()).toBeNull()
  }
)

describe('ActivityUnreadProjectionHost keeps every unread surface on one list', () => {
  it('counts an unread finished turn once, and clears every surface together on Mark all read', async () => {
    seed([done(PANE_A, 'tab-a', WT_A)])
    const view = render(<Surfaces />)
    await expectEverySurface(1)
    expect(screen.getByRole('img', { name: 'Done' }).getAttribute('data-bot-item-status')).toBe(
      'done'
    )
    expect(markAllRead().disabled).toBe(false)
    fireEvent.click(markAllRead())
    // The row read in place stays listed for this visit, drawn read, so nothing jumps away under the pointer;
    // the bell, the Dock and Mark all read already say there is nothing unread.
    await waitFor(() => {
      expect(useActivityUnreadProjection.getState().count).toBe(0)
      const bell = screen.getByRole('button', { name: 'Activity' })
      expect(bell.querySelector('[data-unread-message-pill]')).toBeNull()
      expect(setBadge).toHaveBeenLastCalledWith(0, true)
      expect(markAllRead().disabled).toBe(true)
      expect(screen.queryAllByRole('listitem')).toHaveLength(1)
    })
    view.unmount()
    render(<Surfaces />)
    await expectEverySurface(0)
  })

  it('follows a live arrival up and an acknowledgement back down', async () => {
    seed([done(PANE_A, 'tab-a', WT_A)])
    render(<Surfaces />)
    await expectEverySurface(1)
    act(() => {
      useAppStore.setState({
        agentStatusByPaneKey: acceptedAgentStatuses([
          done(PANE_A, 'tab-a', WT_A),
          done(PANE_B, 'tab-b', WT_A, { updatedAt: NOW - 500, stateStartedAt: NOW - 800 })
        ])
      })
    })
    await expectEverySurface(2)
    act(() => useAppStore.getState().acknowledgeAgents([PANE_B]))
    await expectEverySurface(1)
    act(() => useAppStore.getState().acknowledgeAgents([PANE_A]))
    await expectEverySurface(0)
  })

  it("never counts a bot's own finished turn, which Unreads hides, so Mark all read stays disabled", async () => {
    publishCatalog([BOT])
    seed([done(PANE_BOT, 'tab-bot', BOT_WT)])
    render(<Surfaces />)
    await expectEverySurface(0)
    expect(markAllRead().disabled).toBe(true)
    // A failed turn in the bot's workspace is yours to fix: listed and counted.
    act(() => {
      useAppStore.setState({
        agentStatusByPaneKey: acceptedAgentStatuses([
          done(PANE_BOT, 'tab-bot', BOT_WT, {
            mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: NOW - 2_000 }
          })
        ])
      })
    })
    await expectEverySurface(1)
  })

  it('never counts a dispatched child worker, a deleted workspace, stale persisted markers or unread chats', async () => {
    seed([
      done(PANE_CHILD, 'tab-child', WT_A, { orchestration: { taskId: 't1', dispatchId: 'd1' } }),
      done(PANE_DELETED, 'tab-deleted', WT_DELETED)
    ])
    // What the old bell counted: a ghost bot's unread mark, a vanished pane's completion, a bot's chat replies.
    useAppStore.setState({
      botItemActivityMarks: {
        [botItemActivityMarkKey(LOCAL_EXECUTION_HOST_ID, 'ghost-bot', 'u9')]: { unread: 9 }
      },
      unreadAgentCompletionPanes: { [paneKeyForTab('tab-gone', 9)]: true }
    })
    publishUnreadTargets('local/bot', unreadTargetsOf(3))
    render(<Surfaces />)
    await waitFor(() =>
      expect(useActivityUnreadProjection.getState().allThreads.length).toBeGreaterThan(0)
    )
    expect(useActivityUnreadProjection.getState().unread.map((entry) => entry.key)).toEqual([])
    // The bell and Unreads say nothing; only the Dock carries the three unread chat replies.
    await expectEverySurface(0, 0, 3)
  })

  it('lists and counts an archived workspace’s finished turn the same way', async () => {
    seed([done(PANE_ARCHIVED, 'tab-archived', WT_ARCHIVED)])
    render(<Surfaces />)
    // The archived outcome contributes only to inbox and native unread totals.
    const listed = useActivityUnreadProjection.getState().unread.length
    await expectEverySurface(listed)
    expect(listed).toBe(1)
  })

  it('lists a friend request in Activity and keeps the rail bell clear', async () => {
    seed([])
    const first = peopleSource('acct_me', [friendRequest('req_1')])
    const view = render(<Surfaces people={first} />)
    await expectEverySurface(1)
    // A request is answered, not read: nothing for Mark all read.
    expect(markAllRead().disabled).toBe(true)
    view.rerender(<Surfaces people={peopleSource('acct_other', [])} />)
    await expectEverySurface(0)
  })

  it('keeps the bell clear when a nearby comparison is waiting', async () => {
    seed([])
    render(<Surfaces nearby={nearbySnapshot({ requests: [lane(MAYA, 'incoming')] })} />)
    await expectEverySurface(0)
    expect(document.querySelector('.bg-activity-bell-dot')).toBeNull()
  })

  it("counts a bot's item in Needs you until it is cleared, read or not", async () => {
    seed([])
    items.read = { items: [botItem('u1', 5)], counts: {}, seenEventId: 'e3' }
    publishCatalog([BOT], { [BOT.id]: 1 }, { [BOT.id]: 5 })
    render(<Surfaces />)
    await expectEverySurface(1, 0, 0, 1)
    expect(
      screen.getByRole('img', { name: 'Needs you' }).getAttribute('data-bot-item-status')
    ).toBe('needs_you')
    // Read, the item stays in Needs you: still a row, still counted.
    act(() => {
      useAppStore.getState().applyBotItemActivityMarks({
        [botItemActivityMarkKey(LOCAL_EXECUTION_HOST_ID, BOT.id, 'u1')]: { seen: 5 }
      })
    })
    await expectEverySurface(1, 0, 0, 1)
    act(() => {
      useAppStore.getState().applyBotItemActivityMarks({
        [botItemActivityMarkKey(LOCAL_EXECUTION_HOST_ID, BOT.id, 'u1')]: { seen: 5, cleared: 5 }
      })
    })
    await expectEverySurface(0)
  })

  it('counts a pending connector approval on Bell without lighting up Chat', async () => {
    seed([done(PANE_A, 'tab-a', WT_A)])
    approvals.list = [{ status: 'pending' }]
    stubBots([])
    render(<Surfaces withChat />)
    await expectEverySurface(2, 1, 0, 1)
    expect(
      screen.getByRole('button', { name: 'Chat' }).querySelector('[data-unread-message-pill]')
    ).toBeNull()
  })
})

function botItem(uid: string, othersLast: number): BotItem {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a partial item holding the fields the rows and the marks read.
  return {
    uid,
    number: Number(uid.replace(/\D/g, '')),
    owner: { botId: BOT.id, name: BOT.name },
    title: 'Merge these two tickets?',
    description: null,
    doneMeans: null,
    status: 'needs_you',
    chat: { id: 'chat-1', kind: 'dm', title: null },
    madeBy: null,
    question: null,
    closeNote: null,
    wait: null,
    links: [],
    version: 1,
    lastEventId: `e${othersLast}`,
    othersLastEventId: `e${othersLast}`,
    snoozedUntil: null,
    lastActivityAt: NOW - 60_000
  } as unknown as BotItem
}
