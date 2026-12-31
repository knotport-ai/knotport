// Which of a bot's workspaces each worker runs in, told by host and id together: two hosts can publish
// the same workspace id, and only one of those copies is the worker's.
import { parseExecutionHostId, type ExecutionHostId } from '../execution-host/execution-host'
import type { BotChatTreeChat } from './bot-chat-tree'
import type { BotWorkspaceNesting } from './bot-chat-lines'
import type { BotChatTreeWorker } from './bot-chat-worker'
import { botLineLanes } from './bot-line-lanes'

/** Whether a worker's record allows it to run on `hostId`, a workspace's host as this client names it.
 *  A worker names its host relative to the bot's (`botHostId`), or not at all; what can't be told is
 *  allowed, so the caller decides whether one workspace alone is left. */
export function botWorkerMayRunOn(
  worker: Pick<BotChatTreeWorker, 'hostId' | 'host'>,
  hostId: ExecutionHostId | undefined,
  botHostId: ExecutionHostId | undefined
): boolean {
  const place = parseExecutionHostId(hostId)
  const bot = parseExecutionHostId(botHostId)
  const botServer = bot?.kind === 'runtime' ? bot.id : null
  if (!place || (place.kind === 'ssh' && botServer !== null)) {
    return true
  }
  // An SSH workspace belongs to the computer that connects to it.
  const server = place.kind === 'runtime' ? place.id : null
  const named = parseExecutionHostId(worker.hostId)
  if (named?.kind === 'runtime' && botServer === null) {
    return server === named.id
  }
  // Another server's own pairings are not this client's, so only that it is elsewhere is known.
  if (named?.kind === 'runtime' || worker.host === 'remote') {
    return server !== botServer
  }
  return worker.host === undefined || server === botServer
}

export type BotWorkerLineMatch = {
  /** The identity of the one workspace a worker can run in; none when no listed one or several fit. */
  lineOf: (worker: BotChatTreeWorker) => string | undefined
  /** Two workspaces have this id, listed or as the read's workers place it, so what is known by the id
   *  alone tells nothing about either. */
  isShared: (workspaceId: string) => boolean
}

export function matchBotWorkerLines<T extends { id: string }>(
  chats: readonly BotChatTreeChat[],
  workspaces: readonly T[],
  nesting: BotWorkspaceNesting<T> | undefined
): BotWorkerLineMatch {
  const linesById = new Map<string, Map<string, T>>()
  const add = (line: T): void => {
    const lines = linesById.get(line.id) ?? new Map<string, T>()
    linesById.set(line.id, lines.set(nesting?.identityOf(line) ?? line.id, line))
  }
  for (const root of workspaces) {
    add(root)
    if (nesting) {
      botLineLanes(root, nesting.childrenOf, nesting.identityOf).forEach(add)
    }
  }
  const hosts = nesting?.hosts
  const candidates = (worker: BotChatTreeWorker): string[] =>
    [...(linesById.get(worker.worktreeId ?? '') ?? [])].flatMap(([identity, line]) =>
      !hosts || botWorkerMayRunOn(worker, hosts.of(line), hosts.bot) ? [identity] : []
    )
  const shared = new Set([...linesById].flatMap(([id, lines]) => (lines.size > 1 ? [id] : [])))
  const lineByWorker = new Map<BotChatTreeWorker, string>()
  for (const chat of chats) {
    for (const worker of [...chat.running, ...chat.finished]) {
      const found = candidates(worker)
      if (found.length === 1) {
        lineByWorker.set(worker, found[0]!)
      } else if (worker.worktreeId && linesById.has(worker.worktreeId)) {
        shared.add(worker.worktreeId)
      }
    }
  }
  return {
    lineOf: (worker) => lineByWorker.get(worker),
    isShared: (workspaceId) => shared.has(workspaceId)
  }
}
