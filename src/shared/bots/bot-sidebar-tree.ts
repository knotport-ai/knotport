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
  botLiveWorkspaceIds,
  botSidebarLineNotes,
  type BotSidebarPolicy,
  groupBotWorkspacesByChat,
  chatLinesLimit,
  type BotSidebarLineNote
} from './bot-sidebar-chat-groups'
import { chatTaskCounts, type ChatTask, type ChatTaskCounts } from './bot-chat-tasks'

/** What a chat row's right edge says: a folded chat's task or live counts, else its time; nothing
 *  while it replies. */
export type BotSidebarChatTrailing =
  | { kind: 'tasks'; counts: ChatTaskCounts }
  | { kind: 'summary'; counts: ChatFoldCounts }
  | { kind: 'time'; at: number }

/** A task row with the workspaces and non-worktree runs its workers made, which list under it instead of under the chat. */
export type BotSidebarTaskView<T> = {
  task: ChatTask
  lines: T[]
  /** Bot-initiated runs on this task not represented by a workspace card in `lines`. */
  workers: BotChatTreeWorker[]
  /** One of its workers waits on the owner, so it shows them unfolded. */
  attention: boolean
}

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
  /** Its task rows, Needs you first. */
  tasks: BotSidebarTaskView<T>[]
  /** The row has children of its own and can show or hide them together. */
  foldable: boolean
  open: boolean
  trailing: BotSidebarChatTrailing | null
  /** The workspaces shown while open: live first, then the paged rest; the open one always stays. */
  lines: T[]
  /** Bot-initiated runs under this chat not represented by a workspace card in `lines`. */
  workers: BotChatTreeWorker[]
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
  /** Each workspace's note: handed over, or from a closed chat. */
  notes: ReadonlyMap<string, BotSidebarLineNote>
}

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
    /** The mobile workspace list draws worker lines without the desktop chat body. */
    includeChatBody?: boolean
    policy?: BotSidebarPolicy
    /** This client's fold per chat id; undefined stays folded, live or not, but for `openHandoffs`. */
    foldOf: (chatId: string) => BotChatFold | undefined
    /** A chat with no fold of its own shows open while it works on a task another bot handed it, so
     *  that task and its workers are in sight wherever it landed. */
    openHandoffs?: boolean
    /** "Show more" steps taken per chat id. */
    stepsOf: (chatId: string) => number
    /** Pinned chat session IDs sorted immediately below Home. */
    pinnedChatIds?: readonly string[]
    includeFormerHomes?: boolean
    /** When provided, excludes unpinned idle chats inactive past the threshold (default 72h). */
    inactive?: BotChatInactiveOptions
  } & ({ activeLineId: string | null } | { activeLine: T | undefined })
): BotSidebarTree<T> {
  const groups = groupBotWorkspacesByChat(
    input.chats,
    input.workspaces,
    input.workspaceChats,
    input.pinnedChatIds,
    input.includeFormerHomes,
    input.policy,
    input.inactive
  )
  const liveIds = botLiveWorkspaceIds(input.chats)
  const isActiveLine =
    'activeLine' in input
      ? (line: T) => line === input.activeLine
      : (line: T) => line.id === input.activeLineId
  const chats = groups.map(({ chat, workspaces: all }): BotSidebarChatView<T> => {
    const { tasks, workspaces, workers } = taskLines(chat, all)
    const hasChatBody =
      tasks.length > 0 ||
      Boolean(chat.requests?.length) ||
      chat.negotiation !== undefined ||
      Boolean(chat.activity && chat.activity.kind !== 'idle')
    const foldable =
      workspaces.length > 0 ||
      workers.length > 0 ||
      (input.includeChatBody !== false && hasChatBody)
    const fold =
      input.foldOf(chat.chatId) ??
      (input.openHandoffs && chatHasActiveHandoff(chat) ? 'open' : 'folded')
    const open = foldable && fold === 'open'
    const steps = input.stepsOf(chat.chatId)
    const limit = chatLinesLimit(workspaces, liveIds, steps)
    const page = visibleWithOverflow(workspaces, limit, isActiveLine)
    const liveWorkerCount = workers.filter(isLiveWorker).length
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
      tasks,
      foldable,
      open,
      trailing: chatTrailing(chat, foldable && !open, open),
      lines: page.visible,
      workers: workerPage.visible,
      firstPage:
        steps > 0
          ? {
              lines: visibleWithOverflow(
                workspaces,
                chatLinesLimit(workspaces, liveIds, 0),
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
  const listed = new Set(groups.flatMap((group) => group.workspaces.map((line) => line.id)))
  return {
    chats,
    stray: input.workspaces.filter((line) => isActiveLine(line) && !listed.has(line.id)),
    notes: botSidebarLineNotes(input.chats)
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

function isLiveWorker(worker: BotChatTreeWorker): boolean {
  return (
    worker.state === 'running' ||
    worker.state === 'needs-you' ||
    worker.state === 'asking-bot' ||
    worker.state === 'unreachable'
  )
}

/** Each task's workspaces and non-worktree runs, in the chat's order; a workspace lists under the
 *  first task with a worker in it, and the rest stay the chat's. */
function taskLines<T extends { id: string }>(
  chat: BotChatTreeChat,
  workspaces: readonly T[]
): { tasks: BotSidebarTaskView<T>[]; workspaces: T[]; workers: BotChatTreeWorker[] } {
  const chatWorkers = [...chat.running, ...chat.finished]
  const byKey = new Map(chatWorkers.map((worker) => [worker.key, worker]))
  const taken = new Set<string>()
  const claimedWorkerKeys = new Set<string>()
  const tasks = (chat.tasks ?? []).map((task): BotSidebarTaskView<T> => {
    const taskWorkers = task.workerKeys.flatMap((key) => byKey.get(key) ?? [])
    taskWorkers.forEach((worker) => claimedWorkerKeys.add(worker.key))
    const ids = new Set(taskWorkers.flatMap((worker) => worker.worktreeId ?? []))
    const lines = workspaces.filter((line) => ids.has(line.id) && !taken.has(line.id))
    lines.forEach((line) => taken.add(line.id))
    const matchedLineIds = new Set(lines.map((line) => line.id))
    const unmatchedWorkers = taskWorkers.filter(
      (worker) => !worker.worktreeId || !matchedLineIds.has(worker.worktreeId)
    )
    return {
      task,
      lines,
      workers: unmatchedWorkers,
      attention: taskWorkers.some((worker) => worker.state === 'needs-you')
    }
  })
  const allWorkspaceIds = new Set(workspaces.map((line) => line.id))
  const unmatchedChatWorkers = chatWorkers.filter(
    (worker) =>
      !claimedWorkerKeys.has(worker.key) &&
      (!worker.worktreeId || !allWorkspaceIds.has(worker.worktreeId))
  )
  return {
    tasks,
    workspaces: workspaces.filter((line) => !taken.has(line.id)),
    workers: unmatchedChatWorkers
  }
}

/** Folded: what its tasks hold, else what runs or waits, else when it last moved. A replying chat's
 *  spinner says enough. A chat with tasks counts them whenever its own workspaces are not open. */
function chatTrailing(
  chat: BotChatTreeChat,
  folded: boolean,
  open: boolean
): BotSidebarChatTrailing | null {
  const tasks = open ? null : chatTaskCounts(chat)
  if (tasks) {
    return { kind: 'tasks', counts: tasks }
  }
  const time = chat.lastActiveAt > 0 ? ({ kind: 'time', at: chat.lastActiveAt } as const) : null
  if (folded) {
    const counts = chatFoldCounts(chat)
    return counts ? { kind: 'summary', counts } : time
  }
  return chat.live === 'replying' ? null : time
}
