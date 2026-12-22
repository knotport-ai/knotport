// One bot's chats with a case of every rule `bots.chats.sidebar` applies, as its host reads them. The
// projection and the desktop sidebar's own rows are both checked against it.
import type { BotChatTreeChat, BotChatTreeRead, BotChatTreeWorker } from './bot-chat-tree'
import { emptyChatTopics, type ChatPlacement, type ChatTopics } from './bot-chat-topics'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
export const SIDEBAR_FIXTURE_NOW = Date.UTC(2026, 11, 21, 12)

export function sidebarChat(
  chatId: string,
  idleMs: number,
  extra: Partial<BotChatTreeChat> = {}
): BotChatTreeChat {
  return {
    chatId,
    title: chatId,
    origin: 'side',
    live: 'idle',
    lastActiveAt: SIDEBAR_FIXTURE_NOW - idleMs,
    unread: false,
    closed: false,
    tab: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...extra
  }
}

function runningWorker(key: string): Pick<BotChatTreeChat, 'running' | 'runningTotal'> {
  const worker: BotChatTreeWorker = {
    key: `worker:${key}`,
    title: `Worker of ${key}`,
    state: 'running',
    startedAt: SIDEBAR_FIXTURE_NOW - HOUR,
    dispatchId: key
  }
  return { running: [worker], runningTotal: 1 }
}

const SYNC = 'Keep local main synced'
const automation = { origin: 'automation', originLabel: SYNC, title: SYNC } as const

const finishedRuns = [1, 2, 3, 4, 5].map((run) =>
  sidebarChat(`sync-run-${run}`, run * HOUR, automation)
)

/** Out of the sidebar's order, as a host may answer them. */
const chats: BotChatTreeChat[] = [
  sidebarChat('loose-older', 30 * HOUR),
  sidebarChat('loose-newer', 2 * HOUR),
  sidebarChat('pinned-old', 20 * DAY, { title: 'Pinned research', liveSessionId: 'pinned-live' }),
  ...finishedRuns,
  sidebarChat('sync-run-active', HOUR, { ...automation, live: 'replying' }),
  sidebarChat('home', 5 * HOUR, { origin: 'home', title: 'Home Chat' }),
  sidebarChat('app-second', HOUR),
  sidebarChat('app-first', 40 * HOUR, {
    ...runningWorker('app-first'),
    tasks: [
      {
        uid: 'item-1',
        number: 1,
        title: 'Ship the switcher',
        state: { kind: 'working', with: [] },
        workerKeys: ['worker:app-first']
      }
    ]
  }),
  sidebarChat('trip', 3 * HOUR),
  sidebarChat('archived-chat', 26 * HOUR),
  sidebarChat('archived-revived', HOUR),
  sidebarChat('retired-hidden', 30 * HOUR),
  sidebarChat('revived-active', HOUR),
  sidebarChat('revived-stale', 10 * DAY),
  sidebarChat('stale', 4 * DAY),
  sidebarChat('stale-restored', 5 * DAY),
  sidebarChat('stale-viewed', 6 * DAY),
  sidebarChat('ended', 2 * DAY, { closed: true, closedAt: SIDEBAR_FIXTURE_NOW - 2 * DAY }),
  sidebarChat('former-home', 9 * DAY, {
    title: 'Previous Home Chat',
    formerHomeAt: SIDEBAR_FIXTURE_NOW - 8 * DAY
  }),
  sidebarChat('negotiation', HOUR, {
    live: 'needs-you',
    negotiation: { kind: 'thread', origin: 'slack', place: '#deals' }
  }),
  sidebarChat('slack-thread', 6 * HOUR, { origin: 'slack', originLabel: '#general', tab: true })
]

const placed = (groupId: string | null, order: number): ChatPlacement => ({
  groupId,
  order,
  source: 'manual',
  locked: false
})
const group = (id: string, name: string, order: number, collapsed = false) => ({
  id,
  name,
  order,
  collapsed,
  nameLocked: true
})
const archivedChat = (chatId: string, idleMs: number) => ({
  [chatId]: {
    at: SIDEBAR_FIXTURE_NOW - DAY,
    activeAt: SIDEBAR_FIXTURE_NOW - idleMs,
    by: 'manual' as const
  }
})

const topics: ChatTopics = {
  ...emptyChatTopics(),
  viewMode: 'topic',
  revision: 7,
  groupArchive: true,
  groups: [
    group('app', 'App', 0),
    group('trips', 'Road Trips', 1, true),
    { ...group('retired', 'Retired', 2), archivedAt: SIDEBAR_FIXTURE_NOW - DAY },
    { ...group('revived', 'Revived', 3), archivedAt: SIDEBAR_FIXTURE_NOW - DAY },
    group('empty', 'Empty', 4)
  ],
  assignments: {
    'app-first': placed('app', 0),
    'app-second': placed('app', 1),
    trip: placed('trips', 0),
    'retired-hidden': placed('retired', 0),
    'revived-active': placed('revived', 0),
    'revived-stale': placed('revived', 1)
  },
  archived: {
    ...archivedChat('archived-chat', 26 * HOUR),
    // Something happened in it an hour ago, after the archive.
    ...archivedChat('archived-revived', 2 * DAY),
    ...archivedChat('retired-hidden', 30 * HOUR)
  },
  restored: { 'stale-restored': SIDEBAR_FIXTURE_NOW - HOUR }
}

const tree: BotChatTreeRead = { chats, workspaceChats: {} }

export const SIDEBAR_FIXTURE = {
  tree,
  topics,
  /** The pinned chat's running session: a pin may hold either id. */
  pinnedChatIds: ['pinned-live'],
  activeSessionIds: ['stale-viewed'],
  now: SIDEBAR_FIXTURE_NOW
}
