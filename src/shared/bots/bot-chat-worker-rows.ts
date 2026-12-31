// Which row stands for each of a chat's workers: the line of the workspace it runs in, else a row of
// its own, and what each of those rows is called.
import type { BotChatTreeChat } from './bot-chat-tree'
import type { ChatTask } from './bot-chat-tasks'
import type { BotChatTreeWorker } from './bot-chat-worker'
import { botWorkerOwnTitle, type BotWorkerTitle } from './bot-worker-title'

/** A chat's row titles, as plain records so an unchanged view compares equal by value. */
export type BotChatWorkerTitles = {
  /** By workspace identity (`BotWorkspaceNesting.identityOf`, else its id): titled by its live worker,
   *  else its newest. */
  lines: Record<string, BotWorkerTitle>
  /** By worker key: the workers with a row of their own. */
  workers: Record<string, BotWorkerTitle>
}

export function isLiveBotWorker(worker: BotChatTreeWorker): boolean {
  return (
    worker.state === 'running' ||
    worker.state === 'needs-you' ||
    worker.state === 'asking-bot' ||
    worker.state === 'unreachable'
  )
}

/** A chat's workers as rows, given the workspace each runs in of those its lines draw (`lineOf`, nested
 *  ones included). A line stands for its lead worker, and for the ended ones there on the same item or on no open one. Any
 *  other live worker keeps its own row, on the same item or not, as does one on another item, or one no
 *  line draws: a main-checkout, folder or headless run, or one that two workspaces might hold. */
export function botChatWorkerRows(
  chat: Pick<BotChatTreeChat, 'running' | 'finished' | 'tasks'>,
  lineOf: (worker: BotChatTreeWorker) => string | undefined
): {
  workers: BotChatTreeWorker[]
  titles: BotChatWorkerTitles
  /** The worker each drawn workspace's line stands for, by its identity. */
  leads: Record<string, BotChatTreeWorker>
} {
  const itemOf = new Map<string, ChatTask>()
  for (const task of chat.tasks ?? []) {
    for (const key of task.workerKeys) {
      if (!itemOf.has(key)) {
        itemOf.set(key, task)
      }
    }
  }
  // Newest first within each list, live workers before ended ones.
  const leads = new Map<string, BotChatTreeWorker>()
  for (const worker of [...newestFirst(chat.running), ...newestFirst(chat.finished)]) {
    const line = lineOf(worker)
    if (line !== undefined && !leads.has(line)) {
      leads.set(line, worker)
    }
  }
  const workers = [...chat.running, ...chat.finished].filter((worker) => {
    const lead = leads.get(lineOf(worker) ?? '')
    if (!lead || lead === worker) {
      return !lead
    }
    const item = itemOf.get(worker.key)
    return isLiveBotWorker(worker) || (item !== undefined && item.uid !== itemOf.get(lead.key)?.uid)
  })
  const rowsOfItem = new Map<string, number>()
  for (const worker of [...leads.values(), ...workers]) {
    const uid = itemOf.get(worker.key)?.uid
    if (uid) {
      rowsOfItem.set(uid, (rowsOfItem.get(uid) ?? 0) + 1)
    }
  }
  const titleOf = (worker: BotChatTreeWorker): BotWorkerTitle => {
    const own = botWorkerOwnTitle(worker)
    const item = itemOf.get(worker.key)
    return item
      ? {
          own,
          item: { number: item.number, title: item.title },
          ...((rowsOfItem.get(item.uid) ?? 0) > 1 ? { shared: true as const } : {})
        }
      : { own }
  }
  return {
    workers,
    leads: Object.fromEntries(leads),
    titles: {
      lines: Object.fromEntries([...leads].map(([line, worker]) => [line, titleOf(worker)])),
      workers: Object.fromEntries(workers.map((worker) => [worker.key, titleOf(worker)]))
    }
  }
}

function newestFirst(workers: readonly BotChatTreeWorker[]): BotChatTreeWorker[] {
  return workers.toSorted((a, b) => b.startedAt - a.startedAt)
}
