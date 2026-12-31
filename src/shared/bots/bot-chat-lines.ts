// Which of a bot's workspaces list under its chats, and how they nest: each one, nested or not, stands
// on a worker of its own and sits under that worker's chat.
import type { ExecutionHostId } from '../execution-host/execution-host'
import type { BotChatTreeChat } from './bot-chat-tree'
import { botLineLanes } from './bot-line-lanes'
import type { BotWorkerLineMatch } from './bot-worker-line-match'

/** How a client's workspaces nest under one another. */
export type BotWorkspaceNesting<T> = {
  childrenOf: (line: T) => readonly T[]
  /** Its own across hosts, where two can have the same id. */
  identityOf: (line: T) => string
  /** The bot's host and each workspace's, which tell workspaces with the same id apart. */
  hosts?: { bot: ExecutionHostId; of: (line: T) => ExecutionHostId | undefined }
  /** An agent works or waits in it now, by this client's own status. The host reports only agents right
   *  under the bot, so this keeps one a worker started further down without a Dispatch. */
  hasLiveAgent?: (line: T) => boolean
}

export type BotChatLines<T> = {
  /** The lines that lead a branch, and the open workspace when no chat has it. */
  roots: T[]
  /** Each line's children under the same chat, by its identity. */
  childrenByIdentity: ReadonlyMap<string, T[]>
  /** The chat each root sits under; none for an open workspace no worker ran in. */
  chatIdOf: (root: T) => string | undefined
  /** Every line `root` draws, itself first. */
  linesOf: (root: T) => readonly T[]
  /** The root a line is drawn under, by the line's identity. */
  rootOf: (identity: string) => T | undefined
  identityOf: (line: T) => string
  /** Workspaces an agent works or waits in now, by identity. */
  liveAgentLines: ReadonlySet<string>
  /** The chats those list under. */
  liveAgentChatIds: ReadonlySet<string>
}

/** The chat a workspace's worker belongs to: its newest Dispatch's, else the listed one naming it, else
 *  Home. Undefined when no worker runs or ever ran there. The read places a workspace by its id alone,
 *  so one of two that share an id takes only the chat of a worker known to run in it. */
export function botWorkspaceChatIdOf<T extends { id: string }>(
  chats: readonly BotChatTreeChat[],
  listed: readonly BotChatTreeChat[],
  {
    workspaceChats,
    workspacesWithoutWorkers
  }: {
    workspaceChats: Readonly<Record<string, string>>
    workspacesWithoutWorkers?: readonly string[]
  },
  match: BotWorkerLineMatch,
  identityOf: (line: T) => string
): (line: T) => string | undefined {
  const hasWorker = workspaceWorkerEvidence(chats, workspaceChats, workspacesWithoutWorkers)
  // Fallback chat ownership from chat worker records so main-checkout or folder runs whose
  // worktreeId is absent from workspaceChats still land under their originating chat.
  const workerChats = new Map<string, string>()
  for (const chat of listed) {
    for (const worker of [...chat.running, ...chat.finished]) {
      if (worker.worktreeId && !workerChats.has(worker.worktreeId)) {
        workerChats.set(worker.worktreeId, chat.chatId)
      }
    }
  }
  const homeId = openHome(chats)?.chatId
  const newestByLine = new Map<string, { chatId: string; at: number }>()
  for (const chat of chats) {
    for (const worker of [...chat.running, ...chat.finished]) {
      const line = match.lineOf(worker)
      if (line !== undefined && (newestByLine.get(line)?.at ?? -1) < worker.startedAt) {
        newestByLine.set(line, { chatId: chat.chatId, at: worker.startedAt })
      }
    }
  }
  return (line) => {
    const { id } = line
    if (match.isShared(id)) {
      return newestByLine.get(identityOf(line))?.chatId
    }
    return hasWorker(id) ? (workspaceChats[id] ?? workerChats.get(id) ?? homeId) : undefined
  }
}

function openHome(chats: readonly BotChatTreeChat[]): BotChatTreeChat | undefined {
  return chats.find((chat) => chat.origin === 'home' && !chat.closed)
}

/** Whether a worker runs or ever ran in a workspace: one the read names, or a Dispatch past its shown
 *  page, which still places the workspace. */
function workspaceWorkerEvidence(
  chats: readonly BotChatTreeChat[],
  workspaceChats: Readonly<Record<string, string>>,
  workspacesWithoutWorkers: readonly string[] | undefined
): (workspaceId: string) => boolean {
  const named = new Set(
    chats.flatMap((chat) =>
      [...chat.running, ...chat.finished].flatMap(
        (worker) => worker.worktreeId ?? worker.placedWorktreeId ?? []
      )
    )
  )
  const without = new Set(workspacesWithoutWorkers)
  // An older host places every other workspace under Home without saying which had a worker. One it
  // places there counts only while Home has finished workers this read did not show.
  const home = openHome(chats)
  const homeCounts =
    workspacesWithoutWorkers !== undefined ||
    home === undefined ||
    home.finishedTotal > home.finished.length
  return (id) =>
    named.has(id) ||
    (workspaceChats[id] !== undefined &&
      !without.has(id) &&
      (homeCounts || workspaceChats[id] !== home.chatId))
}

/** Lists each workspace once: under its nearest ancestor of the same chat, else at the top of its own.
 *  One no worker ran in is left out, and those under it move up. One with a live agent always lists:
 *  under its own chat, else with what it is nested under, else under Home, as a closed chat's running
 *  worker does. */
export function placeBotChatLines<T extends { id: string }>(
  workspaces: readonly T[],
  { childrenOf, identityOf, hasLiveAgent }: BotWorkspaceNesting<T>,
  chats: readonly BotChatTreeChat[],
  chatOfWorkspace: (line: T) => string | undefined,
  isOpen: (line: T) => boolean,
  /** The chats that list once an agent works under them. */
  listable: ReadonlySet<string>
): BotChatLines<T> {
  const homeId = openHome(chats)?.chatId
  const nested = new Set(
    workspaces.flatMap((line) => botLineLanes(line, childrenOf, identityOf).map(identityOf))
  )
  const roots: T[] = []
  const childrenByIdentity = new Map<string, T[]>()
  const chatIds = new Map<string, string>()
  const liveAgentLines = new Set<string>()
  const liveAgentChatIds = new Set<string>()
  const seen = new Set<string>()
  type Above = readonly { identity: string; chatId: string }[]
  const visit = (line: T, above: Above): void => {
    const identity = identityOf(line)
    if (seen.has(identity)) {
      return
    }
    seen.add(identity)
    let chatId = chatOfWorkspace(line)
    // Asked whatever chat it had: an agent can start in a workspace whose own worker ended long ago.
    if ((chatId !== undefined || nested.has(identity)) && hasLiveAgent?.(line)) {
      if (chatId === undefined || !listable.has(chatId)) {
        chatId = above.findLast((each) => listable.has(each.chatId))?.chatId ?? homeId ?? chatId
      }
      if (chatId !== undefined) {
        liveAgentLines.add(identity)
        liveAgentChatIds.add(chatId)
      }
    }
    if (chatId === undefined) {
      if (isOpen(line)) {
        roots.push(line)
      }
    } else {
      chatIds.set(identity, chatId)
      const parent = above.findLast((each) => each.chatId === chatId)
      if (parent) {
        childrenByIdentity.set(parent.identity, [
          ...(childrenByIdentity.get(parent.identity) ?? []),
          line
        ])
      } else {
        roots.push(line)
      }
    }
    const below = chatId === undefined ? above : [...above, { identity, chatId }]
    for (const child of childrenOf(line)) {
      visit(child, below)
    }
  }
  // One that another nests is reached from there; two that nest each other start from the first.
  for (const line of [
    ...workspaces.filter((each) => !nested.has(identityOf(each))),
    ...workspaces.filter((each) => nested.has(identityOf(each)))
  ]) {
    visit(line, [])
  }
  const linesByRoot = new Map(
    roots.map((root) => [
      root,
      [
        root,
        ...botLineLanes(root, (line) => childrenByIdentity.get(identityOf(line)) ?? [], identityOf)
      ]
    ])
  )
  const rootByLine = new Map(
    [...linesByRoot].flatMap(([root, lines]) =>
      lines.map((line) => [identityOf(line), root] as const)
    )
  )
  return {
    roots,
    childrenByIdentity,
    chatIdOf: (root) => chatIds.get(identityOf(root)),
    linesOf: (root) => linesByRoot.get(root) ?? [root],
    rootOf: (identity) => rootByLine.get(identity),
    identityOf,
    liveAgentLines,
    liveAgentChatIds
  }
}

/** The lines of a list that nests none: every workspace leads its own. */
export function flatBotChatLines<T extends { id: string }>(
  workspaces: readonly T[],
  chatOfWorkspace: (line: T) => string | undefined
): BotChatLines<T> {
  return {
    roots: [...workspaces],
    childrenByIdentity: new Map(),
    chatIdOf: chatOfWorkspace,
    linesOf: (root) => [root],
    rootOf: () => undefined,
    identityOf: ({ id }) => id,
    liveAgentLines: new Set(),
    liveAgentChatIds: new Set()
  }
}
