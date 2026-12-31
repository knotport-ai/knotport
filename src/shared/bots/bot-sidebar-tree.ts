// A bot's chats in the left list with the workspaces their workers made: one model the desktop sidebar
// and the phone's host list both draw, so order, folds, paging and trailing text never diverge.
import { chatHasActiveHandoff } from './bot-chat-task-handoff'
import { visibleWithOverflow } from '../list-overflow'
import {
  CHAT_TREE_CAPS,
  chatFoldCounts,
  type BotChatFold,
  type BotChatTranslate,
  type BotChatTreeChat,
  type BotChatTreeWorker,
  type ChatFoldCounts
} from './bot-chat-tree'
import type { BotChatInactiveOptions } from './bot-chat-archive'
import {
  botWorkspaceChatIdOf,
  flatBotChatLines,
  placeBotChatLines,
  type BotChatLines,
  type BotWorkspaceNesting
} from './bot-chat-lines'
import {
  botLiveRoots,
  botSidebarLineNotes,
  botSidebarListedChats,
  type BotSidebarPolicy,
  groupBotWorkspacesByChat,
  chatLinesLimit,
  type BotSidebarLineNote
} from './bot-sidebar-chat-groups'
import {
  botChatWorkerRows,
  isLiveBotWorker,
  type BotChatWorkerTitles
} from './bot-chat-worker-rows'
import { matchBotWorkerLines } from './bot-worker-line-match'

/** What a chat row's right edge says: a folded chat's live worker counts, else its time; nothing
 *  while it replies. */
export type BotSidebarChatTrailing =
  | { kind: 'summary'; counts: ChatFoldCounts }
  | { kind: 'time'; at: number }

/** A chat's "Show more" for its workers: how many lines its next step adds. */
export type BotSidebarWorkerPaging = { count: number }

export function botSidebarWorkerPagingLabel(
  t: BotChatTranslate,
  paging: BotSidebarWorkerPaging
): string {
  return t('bots.chats.showMoreWorkers', 'Show {{count}} more workers', {
    count: paging.count,
    defaultValue_one: 'Show {{count}} more worker'
  })
}

export type BotSidebarChatView<T> = {
  chat: BotChatTreeChat
  /** The row has workers of its own and can show or hide them together. */
  foldable: boolean
  open: boolean
  trailing: BotSidebarChatTrailing | null
  /** The workspaces shown while open: live first, then the paged rest; the open one always stays. */
  lines: T[]
  /** Bot-initiated runs under this chat that no workspace's line stands for. */
  workers: BotChatTreeWorker[]
  /** What each of those rows is called, with the open item its worker is on. */
  titles: BotChatWorkerTitles
  /** The worker each workspace's line stands for, by its identity (`BotChatWorkerTitles.lines`). */
  leads: Readonly<Record<string, BotChatTreeWorker>>
  /** The rows that stay visible when extra pages close, including an active line past the cap. */
  firstPage?: { lines: T[]; workers: BotChatTreeWorker[] }
  paging: BotSidebarWorkerPaging | null
  /** "Show more" steps taken; above 0, "Show fewer" applies. */
  steps: number
}

export type BotSidebarTree<T> = {
  chats: BotSidebarChatView<T>[]
  /** The open workspace when no listed chat has it, so the sidebar still shows where you are. A worker
   *  lists only under a listed chat; the rest stay in the Chats tab. */
  stray: T[]
  /** Each workspace's note, by its identity: handed over, or from a closed chat. */
  notes: ReadonlyMap<string, BotSidebarLineNote>
  /** The lines a worker runs in, or an agent works in, themselves or in a workspace they draw. */
  liveRoots: ReadonlySet<T>
} & Pick<
  BotChatLines<T>,
  'childrenByIdentity' | 'linesOf' | 'rootOf' | 'identityOf' | 'liveAgentChatIds'
>

/** Whether a bot's chats and workspaces list under its row. Nothing does while its host is down: no
 *  client keeps a down host's chats, so both apps show only the dimmed row, not one a stale list. */
export function botListsUnderRow(row: { folded: boolean; hostDown: boolean }): boolean {
  return !row.folded && !row.hostDown
}

/** A bot's sidebar chats from the host's read: each listed chat with its workspaces. */
export function buildBotSidebarTree<T extends { id: string }>(
  input: {
    /** In `orderBotChats` order. */
    chats: readonly BotChatTreeChat[]
    /** The bot's workspaces in the list's order, hidden ones already left out. */
    workspaces: readonly T[]
    workspaceChats: Readonly<Record<string, string>>
    /** The mobile workspace list draws worker rows without the desktop's negotiation line. */
    includeChatBody?: boolean
    policy?: BotSidebarPolicy
    /** This client's fold per chat id; undefined stays folded, live or not, but for `openHandoffs`. */
    foldOf: (chatId: string) => BotChatFold | undefined
    /** A chat with no fold of its own shows open while it works on a task another bot handed it, so
     *  that task's workers are in sight wherever it landed. */
    openHandoffs?: boolean
    /** "Show more" steps taken per chat id. */
    stepsOf: (chatId: string) => number
    /** Pinned chat session IDs sorted immediately below Home. */
    pinnedChatIds?: readonly string[]
    includeFormerHomes?: boolean
    /** When provided, excludes unpinned idle chats inactive past the threshold (default 72h). */
    inactive?: BotChatInactiveOptions
    /** `BotChatTreeRead.workspacesWithoutWorkers`. */
    workspacesWithoutWorkers?: readonly string[]
    /** How the workspaces nest; without it each is a line of its own. */
    nesting?: BotWorkspaceNesting<T>
  } & ({ activeLineId: string | null } | { isOpenLine: (line: T) => boolean })
): BotSidebarTree<T> {
  const isOpenLine =
    'isOpenLine' in input ? input.isOpenLine : (line: T) => line.id === input.activeLineId
  const pinnedChats = input.pinnedChatIds?.length ? new Set(input.pinnedChatIds) : undefined
  const listedWith = (liveAgentChatIds?: ReadonlySet<string>): BotChatTreeChat[] =>
    botSidebarListedChats(
      input.chats,
      pinnedChats,
      input.includeFormerHomes,
      input.policy,
      input.inactive,
      liveAgentChatIds
    )
  const match = matchBotWorkerLines(input.chats, input.workspaces, input.nesting)
  const chatOfWorkspace = botWorkspaceChatIdOf<T>(
    input.chats,
    listedWith(),
    input,
    match,
    input.nesting?.identityOf ?? (({ id }) => id)
  )
  const allChatIds = new Set(input.chats.map(({ chatId }) => chatId))
  const placed = input.nesting
    ? placeBotChatLines(
        input.workspaces,
        input.nesting,
        input.chats,
        chatOfWorkspace,
        isOpenLine,
        new Set(listedWith(allChatIds).map(({ chatId }) => chatId))
      )
    : flatBotChatLines(input.workspaces, chatOfWorkspace)
  const groups = groupBotWorkspacesByChat(
    input.chats,
    input.workspaces,
    input.workspaceChats,
    input.pinnedChatIds,
    input.includeFormerHomes,
    input.policy,
    input.inactive,
    { lines: placed, match }
  )
  const liveRoots = botLiveRoots(input.chats, placed, match)
  const isActiveLine = (root: T): boolean => placed.linesOf(root).some(isOpenLine)
  const chats = groups.map(({ chat, workspaces }): BotSidebarChatView<T> => {
    // Only its workers list under a chat; its items stay in the bot's item lists.
    const drawn = new Set(
      workspaces.flatMap((root) => placed.linesOf(root).map((line) => placed.identityOf(line)))
    )
    const { workers, titles, leads } = botChatWorkerRows(chat, (worker) => {
      const line = match.lineOf(worker)
      return line !== undefined && drawn.has(line) ? line : undefined
    })
    const foldable =
      workspaces.length > 0 ||
      workers.length > 0 ||
      (input.includeChatBody !== false && chat.negotiation !== undefined)
    const fold =
      input.foldOf(chat.chatId) ??
      (input.openHandoffs && chatHasActiveHandoff(chat) ? 'open' : 'folded')
    const open = foldable && fold === 'open'
    const steps = input.stepsOf(chat.chatId)
    const limit = chatLinesLimit(workspaces, liveRoots, steps)
    const page = visibleWithOverflow(workspaces, limit, isActiveLine)
    const liveWorkerCount = workers.filter(isLiveBotWorker).length
    const workerLimit = liveWorkerCount + CHAT_TREE_CAPS.finishedShown + steps * CHAT_TREE_CAPS.step
    const workerPage = visibleWithOverflow(workers, workerLimit, () => false)
    const hiddenCount = page.hiddenCount + workerPage.hiddenCount
    const nextCount =
      (page.hiddenCount > 0
        ? nextStepCount(workspaces, limit, page.visible.length, isActiveLine)
        : 0) +
      (workerPage.hiddenCount > 0
        ? nextStepCount(workers, workerLimit, workerPage.visible.length, () => false)
        : 0)
    return {
      chat,
      foldable,
      open,
      trailing: chatTrailing(chat, foldable && !open),
      lines: page.visible,
      workers: workerPage.visible,
      titles,
      leads,
      firstPage:
        steps > 0
          ? {
              lines: visibleWithOverflow(
                workspaces,
                chatLinesLimit(workspaces, liveRoots, 0),
                isActiveLine
              ).visible,
              workers: visibleWithOverflow(workers, liveWorkerCount + CHAT_TREE_CAPS.finishedShown)
                .visible
            }
          : undefined,
      paging: hiddenCount === 0 ? null : { count: nextCount },
      steps
    }
  })
  const listed = new Set(groups.flatMap((group) => group.workspaces))
  return {
    chats,
    stray: placed.roots.filter((line) => isActiveLine(line) && !listed.has(line)),
    notes: botSidebarLineNotes(input.chats, match),
    childrenByIdentity: placed.childrenByIdentity,
    linesOf: placed.linesOf,
    rootOf: placed.rootOf,
    identityOf: placed.identityOf,
    liveAgentChatIds: placed.liveAgentChatIds,
    liveRoots
  }
}

/** The lines a chat's next step adds: the open line kept past the cap already shows, and a step that
 *  would leave one line hidden shows it too. */
function nextStepCount<T>(
  lines: readonly T[],
  limit: number,
  shown: number,
  isActiveLine: (line: T) => boolean
): number {
  const nextLimit = limit + CHAT_TREE_CAPS.step
  const keptPastNext = shown > limit && lines.findIndex(isActiveLine) >= nextLimit
  const next = Math.min(lines.length, nextLimit) + (keptPastNext ? 1 : 0)
  return (next >= lines.length - 1 ? lines.length : next) - shown
}

/** Folded: what runs or waits, else when it last moved. A replying chat's spinner says enough. */
function chatTrailing(chat: BotChatTreeChat, folded: boolean): BotSidebarChatTrailing | null {
  const time = chat.lastActiveAt > 0 ? ({ kind: 'time', at: chat.lastActiveAt } as const) : null
  if (folded) {
    const counts = chatFoldCounts(chat)
    return counts ? { kind: 'summary', counts } : time
  }
  return chat.live === 'replying' ? null : time
}
