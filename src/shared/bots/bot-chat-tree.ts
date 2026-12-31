// A bot's chats with the workers each one started nested under it: the Activity panel's and sidebar's one list.
import { isBotGroupMemberSession } from './bot-group'
import type { BotChatTreeGroup, ChatActivity } from './bot-chat-activity'
import type { ChatRequest, ChatTask, NegotiationParty } from './bot-chat-tasks'
import type { BotChatTreeWorker, BotChatPerson, BotChatWhose } from './bot-chat-worker'

export type { BotChatTreeWorker, BotChatPerson, BotChatWhose }

/** What a chat row's icon shows: Home Chat, an outside thread's mark, an automation or a side chat. */
export type BotChatOrigin = 'home' | 'slack' | 'linear' | 'github' | 'automation' | 'side'

export type BotChatTreeChat = {
  chatId: string
  title: string
  origin: BotChatOrigin
  /** The thread's place or the automation's name, e.g. '#knotport'. */
  originLabel?: string
  /** Another person's Home Chat, by their name; the row draws a house. Absent from older hosts. */
  homeOf?: string
  live: 'replying' | 'needs-you' | 'idle'
  /** The session running the chat now, when a /clear moved it past `chatId`: its status is keyed
   *  by this id. Absent from older hosts. */
  liveSessionId?: string
  lastActiveAt: number
  /** Filled by each client from its own acks against `turnDone`; the host can't know them. */
  unread: boolean
  /** Local explicit unread protection, projected by the viewing renderer. */
  manuallyUnread?: boolean
  /** The chat's finished turn still showing: its status row's pane key and when it finished. */
  turnDone?: { paneKey: string; at: number }
  replyHistory?: {
    paneKey: string
    sequence?: number
    baseline?: number
    seenThrough?: number
    /** `quiet`: an earlier build counted it though no person asked for it. */
    turns: { id: string; at: number; quiet?: true }[]
    /** Replies no person asked for: they show a dot and never count. Older hosts omit both. */
    quiet?: { id: string; at: number }[]
    quietSeenAt?: number
  }
  /** Replies this viewer has not read. Filled by whoever knows the viewer's reads: the host in
   *  `bots.chats.sidebar`, each desktop window from its own receipts. */
  unreadReplies?: number
  /** Something moved here that nobody asked for and this viewer has not seen. */
  quietActivity?: boolean
  closed: boolean
  closedAt?: number
  /** When this viewer's Home was replaced. Absent on older hosts and on other chats. */
  formerHomeAt?: number
  /** When this viewer's archive took it out of the sidebar (History › Archived lists it). Filled by
   *  each client from its archive (`botChatArchivedAt`), never by the host. */
  archivedAt?: number
  /** Its tab is open where it is viewed: the host's own tabs for the owner; a teammate's client fills
   *  it from its own tabs (`withViewerChatTabs`), since the host never sends its tabs to them. Absent
   *  from an older host. */
  tab?: boolean
  /** A thread the bot started on its own that the owner has not opened yet. */
  unseen?: boolean
  /** A terminal-only automation run, listed as a chat of its own: opening it reveals its terminal. */
  run?: { automationId: string; runId: string; worktreeId?: string; paneKey?: string }
  /** Line 2: the last thing said. */
  preview?: string
  /** The teammate it acts for, on the owner's list; absent for the owner's own and unrecorded chats. */
  person?: BotChatPerson
  /** Everyone else with a worker under it, by each Run's starter, finished ones the rows leave out
   *  included. Absent from older hosts and when there is no one else. */
  workPeople?: BotChatWhose[]
  /** Needs-you first, then newest; up to the page the host was asked for. */
  running: BotChatTreeWorker[]
  runningTotal: number
  /** Newest settled first; the last `finishedShown`, or a later page. */
  finished: BotChatTreeWorker[]
  finishedTotal: number
  /** Of `finishedTotal`, how many failed, for the folded line. */
  failedTotal: number
  /** What it is doing and with whom. Absent from older hosts and from one chat's page. */
  activity?: ChatActivity
  /** Its open items in sight, a row each: Needs you, In progress, Waiting. Absent from older hosts
   *  and from one chat's page. */
  tasks?: ChatTask[]
  /** Questions and tasks the owner's other bots sent it that are still open. Absent from older hosts. */
  requests?: ChatRequest[]
  /** Its other side, when that is not the reader's own: a negotiation. Absent from older hosts. */
  negotiation?: NegotiationParty
}

/** `bots.chatTree`'s full read. */
export type BotChatTreeRead = {
  /** The conversation list is authoritative but the host could not read the tab inventory. */
  tabsUnavailable?: boolean
  chats: BotChatTreeChat[]
  /** Every workspace under the bot, by the chat it sits under (Home Chat when none has it). */
  workspaceChats: Record<string, string>
  /** Those of them no worker ever ran in, such as ones moved under the bot by hand. Absent from older
   *  hosts. */
  workspacesWithoutWorkers?: string[]
  /** The groups the bot is a member of, newest first, for its owner. Absent from older hosts. */
  groups?: BotChatTreeGroup[]
}

export const CHAT_TREE_CAPS = {
  runningShown: 5,
  finishedShown: 2,
  step: 8
} as const

/** A chat or one of its workers waits on the owner. */
function waitsOnOwner(chat: BotChatTreeChat): boolean {
  return chat.live === 'needs-you' || chat.running.some((worker) => worker.state === 'needs-you')
}

function orderRank(chat: BotChatTreeChat): number {
  if (chat.origin === 'home' && !chat.closed) {
    return 0
  }
  if (chat.closed) {
    return 4
  }
  if (waitsOnOwner(chat)) {
    return 1
  }
  if (chat.live === 'replying') {
    return 2
  }
  return 3
}

/** Home pinned, then chats waiting on the owner, then replying, then newest; closed last. */
export function orderBotChats(chats: readonly BotChatTreeChat[]): BotChatTreeChat[] {
  return [...chats].sort((a, b) => orderRank(a) - orderRank(b) || b.lastActiveAt - a.lastActiveAt)
}

/** Something in it runs, replies or waits on the owner. */
export function chatIsGoing(chat: BotChatTreeChat): boolean {
  return chat.live !== 'idle' || chat.runningTotal > 0
}

/** A teammate's Home and a room may also have side provenance. Their existing rules still apply. */
export function isOrdinaryBotChat(chat: BotChatTreeChat): boolean {
  return (
    chat.origin === 'side' &&
    chat.formerHomeAt === undefined &&
    !chat.homeOf &&
    !chat.negotiation &&
    !chat.run &&
    !isBotGroupMemberSession(chat.chatId)
  )
}

/** Whether a chat row represents a scheduled/event automation run rather than a regular conversation. */
export function isAutomationRunChat(chat: BotChatTreeChat): boolean {
  return chat.origin === 'automation' || Boolean(chat.run)
}

/** An automation run only stays in the active sidebar while actively running, awaiting user attention,
 *  or explicitly pinned; once completed or idle it stays out of Ungrouped. */
export function automationRunNeedsSidebar(chat: BotChatTreeChat, pinned: boolean): boolean {
  return (
    pinned ||
    chatIsGoing(chat) ||
    chat.running.length > 0 ||
    (chat.tasks?.some((task) => task.state.kind === 'needs-you' || task.state.kind === 'working') ??
      false) ||
    (chat.requests?.length ?? 0) > 0
  )
}

/** A chat's workers waiting on the owner. */
export function chatWaitingCount(chat: BotChatTreeChat): number {
  return chat.running.filter((worker) => worker.state === 'needs-you').length
}

export function botChatTreeWorkerIsWorking(worker: BotChatTreeWorker): boolean {
  return worker.state === 'running' && !worker.waitsOnBackground && !worker.idle
}

/** A chat's workers still working, using the available rows to exclude workers known to be resting. */
export function chatRunningCount(chat: BotChatTreeChat): number {
  const notRunning = chat.running.filter((worker) => !botChatTreeWorkerIsWorking(worker)).length
  return chat.runningTotal - notRunning
}

/** What a folded chat's line counts: its workers waiting on the owner and still running. */
export type ChatFoldCounts = { waiting: number; running: number }

/** A folded chat's live counts; null when nothing runs, so the row shows its time. */
export function chatFoldCounts(chat: BotChatTreeChat): ChatFoldCounts | null {
  const waiting = chatWaitingCount(chat)
  const running = chatRunningCount(chat)
  return waiting > 0 || running > 0 ? { waiting, running } : null
}

/** Delete chat's rows: a terminal-only run has no chat, and a live Home (the viewer's own, or another
 *  person's by `homeOf`), where the agent's mail and connectors land, stays. */
export function botChatOffersDelete(chat: BotChatTreeChat): boolean {
  return !chat.run && !((chat.origin === 'home' || chat.homeOf !== undefined) && !chat.closed)
}

/** Rename chat's rows: a terminal-only run has no chat, and a Home (live or another person's)
 *  keeps its Home title. */
export function botChatOffersRename(chat: BotChatTreeChat): boolean {
  return !chat.run && chat.origin !== 'home' && chat.homeOf === undefined
}

/** Each client's `t`: the desktop's and the phone's both fit. */
export type BotChatTranslate = (
  key: string,
  fallback: string,
  values?: Record<string, unknown>
) => string

/** '1 needs you · 3 running' in the reader's language; a zero count drops out. Waiting is an item
 *  status for work waiting on something else, so workers asking the owner say Needs you. */
export function chatFoldSummary(t: BotChatTranslate, counts: ChatFoldCounts): string {
  const { waiting, running } = counts
  return [
    waiting > 0 ? t('bots.chats.needsYouCount', '{{count}} needs you', { count: waiting }) : null,
    running > 0 ? t('bots.chats.runningCount', '{{count}} running', { count: running }) : null
  ]
    .filter(Boolean)
    .join(' · ')
}

/** A manual fold; a chat with none starts folded. */
export type BotChatFold = 'open' | 'folded'

/** One chat of one bot on one host: bot ids are per host, chat ids per bot. */
export function botChatFoldKey(hostId: string, botId: string, chatId: string): string {
  return `${hostId}\u0000${botId}\u0000${chatId}`
}

/** Folds kept; the oldest choices go first past this. */
export const BOT_CHAT_FOLDS_MAX = 500

/** The persisted folds with one choice set (or cleared with null), newest last, capped. */
export function withBotChatFold(
  folds: Readonly<Record<string, BotChatFold>>,
  key: string,
  fold: BotChatFold | null
): Record<string, BotChatFold> {
  const next = Object.entries(folds).filter(([existing]) => existing !== key)
  if (fold) {
    next.push([key, fold])
  }
  return Object.fromEntries(next.slice(-BOT_CHAT_FOLDS_MAX))
}

export function normalizeBotChatFolds(value: unknown): Record<string, BotChatFold> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }
  const entries = Object.entries(value).filter(
    (entry): entry is [string, BotChatFold] => entry[1] === 'open' || entry[1] === 'folded'
  )
  return Object.fromEntries(entries.slice(-BOT_CHAT_FOLDS_MAX))
}

const MERGED_TASK_STATE_RANK: Record<ChatTask['state']['kind'], number> = {
  'needs-you': 0,
  working: 1,
  waiting: 2
}

function mergeChatTasks(chats: readonly BotChatTreeChat[]): ChatTask[] {
  const byUid = new Map<string, ChatTask>()
  for (const chat of chats) {
    for (const task of chat.tasks ?? []) {
      const existing = byUid.get(task.uid)
      if (!existing) {
        byUid.set(task.uid, task)
        continue
      }
      const preferred =
        MERGED_TASK_STATE_RANK[task.state.kind] < MERGED_TASK_STATE_RANK[existing.state.kind]
          ? task
          : existing
      const workerKeys = [...new Set([...existing.workerKeys, ...task.workerKeys])]
      const handoffs = existing.handoffs ?? task.handoffs
      const from = existing.from ?? task.from
      byUid.set(task.uid, {
        ...preferred,
        workerKeys,
        ...(handoffs ? { handoffs } : {}),
        ...(from ? { from } : {})
      })
    }
  }
  return [...byUid.values()].toSorted(
    (a, b) =>
      MERGED_TASK_STATE_RANK[a.state.kind] - MERGED_TASK_STATE_RANK[b.state.kind] ||
      b.number - a.number
  )
}

function mergeChatRequests(chats: readonly BotChatTreeChat[]): ChatRequest[] {
  const byMessageId = new Map<string, ChatRequest>()
  for (const chat of chats) {
    for (const request of chat.requests ?? []) {
      if (!byMessageId.has(request.messageId)) {
        byMessageId.set(request.messageId, request)
      }
    }
  }
  return [...byMessageId.values()]
}

/** The bot's chats as its own lists show them: a group room session belongs to its room, so its row
 *  drops, and its workers, open items, and requests move under Home Chat, where anything without a
 *  chat goes; every worker that waits on the owner keeps a row. With no Home Chat to take them,
 *  nothing moves. Finished workers past the room's shown page stay out: Home's Show more reads only
 *  Home's. */
export function botOwnChatTree<T extends BotChatTreeRead>(tree: T): T {
  const rooms = tree.chats.filter((chat) => isBotGroupMemberSession(chat.chatId))
  const home = tree.chats.find((chat) => chat.origin === 'home' && !chat.closed)
  if (rooms.length === 0 || !home) {
    return tree
  }
  const roomIds = new Set(rooms.map((chat) => chat.chatId))
  const moved = rooms.flatMap((chat) => chat.finished)
  const mergedTasks = mergeChatTasks([home, ...rooms])
  const mergedRequests = mergeChatRequests([home, ...rooms])
  const merged: BotChatTreeChat = {
    ...home,
    running: [...home.running, ...rooms.flatMap((chat) => chat.running)].toSorted(
      (a, b) => Number(b.state === 'needs-you') - Number(a.state === 'needs-you')
    ),
    runningTotal: rooms.reduce((sum, chat) => sum + chat.runningTotal, home.runningTotal),
    finished: [...home.finished, ...moved].toSorted(
      (a, b) => (b.settledAt ?? b.startedAt) - (a.settledAt ?? a.startedAt)
    ),
    finishedTotal: home.finishedTotal + moved.length,
    failedTotal: home.failedTotal + moved.filter((worker) => worker.state === 'failed').length,
    ...(mergedTasks.length > 0 ? { tasks: mergedTasks } : {}),
    ...(mergedRequests.length > 0 ? { requests: mergedRequests } : {})
  }
  const workspaceChats = Object.fromEntries(
    Object.entries(tree.workspaceChats).map(([workspace, chatId]) => [
      workspace,
      roomIds.has(chatId) ? home.chatId : chatId
    ])
  )
  return {
    ...tree,
    chats: tree.chats.flatMap((chat) =>
      roomIds.has(chat.chatId) ? [] : chat === home ? [merged] : [chat]
    ),
    workspaceChats
  }
}
