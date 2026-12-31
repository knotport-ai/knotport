import {
  automationRunNeedsSidebar,
  CHAT_TREE_CAPS,
  isAutomationRunChat,
  isOrdinaryBotChat,
  type BotChatTreeChat,
  type BotChatTreeWorker
} from './bot-chat-tree'
import { isBotChatInactiveForHistory, type BotChatInactiveOptions } from './bot-chat-archive'
import { botWorkspaceChatIdOf, flatBotChatLines, type BotChatLines } from './bot-chat-lines'
import { matchBotWorkerLines, type BotWorkerLineMatch } from './bot-worker-line-match'
import { isPinnedKey, partitionPinnedFirst } from '../sidebar-pins'

export { isOrdinaryBotChat }

export type BotSidebarChatGroup<T> = { chat: BotChatTreeChat; workspaces: T[] }

/** A shared agent's chats with `tab` as this computer has them: the host's tabs are its owner's, so
 *  a chat has one here when a tab of it (or of its /clear successor) is open here. */
export function withViewerChatTabs(
  chats: readonly BotChatTreeChat[],
  openSessionIds: ReadonlySet<string>
): BotChatTreeChat[] {
  return chats.map((chat) => ({
    ...chat,
    tab:
      openSessionIds.has(chat.chatId) ||
      (chat.liveSessionId !== undefined && openSessionIds.has(chat.liveSessionId))
  }))
}

export type BotSidebarPolicy = 'desktop' | 'mobile'

/** The host already scoped the tree to its viewer. A tab is just one view of an open side chat; an
 *  archived one (`archivedAt`) or inactive unpinned one (`>= 72h`) lists in History instead, and
 *  completed/idle automation runs stay out of the active sidebar unless running, needing attention, or pinned. */
export function botSidebarListedChats(
  chats: readonly BotChatTreeChat[],
  pinnedChatIds?: ReadonlySet<string>,
  includeFormerHomes = false,
  policy: BotSidebarPolicy = 'desktop',
  inactive?: BotChatInactiveOptions,
  /** Chats with an agent at work in a workspace nested under them (`BotChatLines.liveAgentChatIds`). */
  liveAgentChatIds?: ReadonlySet<string>
): BotChatTreeChat[] {
  const candidates = chats.filter((chat) => {
    if (chat.formerHomeAt !== undefined) {
      return includeFormerHomes
    }
    if (chat.closed || chat.archivedAt !== undefined) {
      return false
    }
    const pinned =
      pinnedChatIds !== undefined && isPinnedKey(pinnedChatIds, chat.chatId, [chat.liveSessionId])
    if (isAutomationRunChat(chat)) {
      return automationRunNeedsSidebar(chat, pinned)
    }
    if (inactive && isBotChatInactiveForHistory(chat, pinned, inactive)) {
      return false
    }
    return (
      chat.origin === 'home' ||
      (policy === 'desktop' && isOrdinaryBotChat(chat)) ||
      chat.tab !== false ||
      chat.live !== 'idle' ||
      // The phone leaves quiet side chats out, but never one whose worker, or an agent under it, still runs.
      (policy === 'mobile' &&
        (chat.running.length > 0 || liveAgentChatIds?.has(chat.chatId) === true)) ||
      chat.unread ||
      chat.negotiation !== undefined ||
      (chat.tasks?.length ?? 0) > 0 ||
      (chat.requests?.length ?? 0) > 0 ||
      pinned
    )
  })
  // A /clear successor can coexist with its root on a mixed-version snapshot. Render the root.
  const seen = new Set<string>()
  for (const chat of candidates) {
    if (chat.liveSessionId && chat.liveSessionId !== chat.chatId) {
      seen.add(chat.liveSessionId)
    }
  }
  return candidates.filter(({ chatId }) => {
    if (seen.has(chatId)) {
      return false
    }
    seen.add(chatId)
    return true
  })
}

/** The sidebar's chats (`botSidebarListedChats`) in the panel's order, each with the bot workspaces its
 *  workers have, live ones first. One no worker ever ran in, or whose chat is not listed, is left out. */
export function groupBotWorkspacesByChat<T extends { id: string }>(
  chats: readonly BotChatTreeChat[],
  workspaces: readonly T[],
  workspaceChats: Readonly<Record<string, string>>,
  pinnedChatIds?: readonly string[],
  includeFormerHomes = false,
  policy?: BotSidebarPolicy,
  inactive?: BotChatInactiveOptions,
  /** The workspaces as already placed under the chats, nested ones included, and their workers. */
  drawn?: { lines: BotChatLines<T>; match: BotWorkerLineMatch }
): BotSidebarChatGroup<T>[] {
  const pinnedSet = pinnedChatIds && pinnedChatIds.length > 0 ? new Set(pinnedChatIds) : undefined
  const open = botSidebarListedChats(
    chats,
    pinnedSet,
    includeFormerHomes,
    policy,
    inactive,
    drawn?.lines.liveAgentChatIds
  )
  const nonHome = open.filter((chat) => chat.origin !== 'home')
  const orderedNonHome = pinnedSet
    ? partitionPinnedFirst(nonHome, (chat) =>
        isPinnedKey(pinnedSet, chat.chatId, [chat.liveSessionId])
      )
    : nonHome
  const listed = [...open.filter((chat) => chat.origin === 'home'), ...orderedNonHome]
  const groups = listed.map((chat): BotSidebarChatGroup<T> => ({ chat, workspaces: [] }))
  const byChatId = new Map(groups.map((group) => [group.chat.chatId, group]))
  const match = drawn?.match ?? matchBotWorkerLines(chats, workspaces, undefined)
  const placed =
    drawn?.lines ??
    flatBotChatLines(
      workspaces,
      botWorkspaceChatIdOf(chats, open, { workspaceChats }, match, ({ id }) => id)
    )
  // Within a chat, a workspace waiting on the owner leads, then running ones; Smart order otherwise.
  for (const workspace of rankBotWorkspacesByLive(chats, placed, match)) {
    const chatId = placed.chatIdOf(workspace)
    ;(chatId === undefined ? undefined : byChatId.get(chatId))?.workspaces.push(workspace)
  }
  return groups
}

/** The lines with any a worker waits on the owner in first, then running ones, else in given order. */
function rankBotWorkspacesByLive<T extends { id: string }>(
  chats: readonly BotChatTreeChat[],
  { roots, linesOf, identityOf, liveAgentLines }: BotChatLines<T>,
  { lineOf }: BotWorkerLineMatch
): T[] {
  const ranks = liveWorkspaceRanks(chats, lineOf)
  const rankOf = (line: T): number => {
    const identity = identityOf(line)
    return ranks.get(identity) ?? (liveAgentLines.has(identity) ? 1 : 2)
  }
  const rank = new Map(roots.map((root) => [root, Math.min(...linesOf(root).map(rankOf))]))
  return [...roots].sort((a, b) => rank.get(a)! - rank.get(b)!)
}

/** Each live workspace's rank, by the key `keyOf` gives its workers: 0 when a worker in it waits on the
 *  owner, 1 while one runs. */
function liveWorkspaceRanks(
  chats: readonly BotChatTreeChat[],
  keyOf: (worker: BotChatTreeWorker) => string | undefined
): Map<string, number> {
  const rank = new Map<string, number>()
  for (const chat of chats) {
    for (const worker of chat.running) {
      const key = keyOf(worker)
      if (key) {
        const next = worker.state === 'needs-you' ? 0 : 1
        rank.set(key, Math.min(next, rank.get(key) ?? next))
      }
    }
  }
  return rank
}

/** The workspaces some worker still runs or waits in, by id. */
export function botLiveWorkspaceIds(chats: readonly BotChatTreeChat[]): ReadonlySet<string> {
  return new Set(liveWorkspaceRanks(chats, ({ worktreeId }) => worktreeId).keys())
}

/** The lines a worker runs in, or an agent works in, itself or in a workspace it draws. */
export function botLiveRoots<T extends { id: string }>(
  chats: readonly BotChatTreeChat[],
  { roots, linesOf, identityOf, liveAgentLines }: BotChatLines<T>,
  { lineOf }: BotWorkerLineMatch
): ReadonlySet<T> {
  const ranks = liveWorkspaceRanks(chats, lineOf)
  return new Set(
    roots.filter((root) =>
      linesOf(root).some((line) => {
        const identity = identityOf(line)
        return ranks.has(identity) || liveAgentLines.has(identity)
      })
    )
  )
}

/** A chat's lines on the left: every live one, then the last finished few, then steps of 8. Lines come
 *  live first, as `groupBotWorkspacesByChat` orders them. */
export function chatLinesLimit<T>(
  lines: readonly T[],
  liveRoots: ReadonlySet<T>,
  steps: number
): number {
  const live = lines.filter((line) => liveRoots.has(line)).length
  return live + CHAT_TREE_CAPS.finishedShown + steps * CHAT_TREE_CAPS.step
}

export type BotSidebarLineNote = 'handed-over' | 'from-closed-chat'

/** Each workspace's note, by its identity, from its newest loaded worker: a hand-over or a closed chat's still-running worker. */
export function botSidebarLineNotes(
  chats: readonly BotChatTreeChat[],
  { lineOf }: BotWorkerLineMatch
): Map<string, BotSidebarLineNote> {
  const newest = new Map<string, BotChatTreeWorker>()
  for (const chat of chats) {
    for (const worker of [...chat.running, ...chat.finished]) {
      const line = lineOf(worker)
      const seen = line === undefined ? undefined : newest.get(line)
      if (line !== undefined && (!seen || worker.startedAt > seen.startedAt)) {
        newest.set(line, worker)
      }
    }
  }
  const notes = new Map<string, BotSidebarLineNote>()
  for (const [line, worker] of newest) {
    if (worker.note === 'handed-over' || worker.note === 'from-closed-chat') {
      notes.set(line, worker.note)
    }
  }
  return notes
}
