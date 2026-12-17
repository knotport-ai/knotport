// Ordinary side chats use a capacity, external sources retain their age-based fold.
import { isOrdinaryBotChat } from './bot-sidebar-chat-groups'
import { isPinnedKey } from '../sidebar-pins'
import { chatIsGoing, type BotChatTreeChat, type BotChatTreeWorker } from './bot-chat-tree'
import type { BotSidebarChatView } from './bot-sidebar-tree'

export const QUIET_CHAT_LIMIT = 20

/** Age applies only to other sources. */
export const OLDER_BOT_CHAT_AGE_MS = 24 * 60 * 60 * 1000

/** Fewer than this due, nothing folds: a toggle in place of one row saves nothing. */
const OLDER_BOT_CHATS_MIN = 2

/** A time usable as age evidence: finite and positive; anything else proves nothing. */
function knownTime(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

/** When a settled chat's outcome is dated: a day of quiet is measured from the latest of its turn, mail
 *  and its workers' settle times. 0 when any worker the read shows finished with no settle time (it exited
 *  without reporting, or its record has none and the time shown is its creation): finished workers sort
 *  by start, so an undated exit can sit behind a dated one and nothing proves how long ago it ended. Only
 *  the read's shown finished workers (the newest page) count. */
function settledChatDatedAt(chat: BotChatTreeChat): number {
  let settledAt = 0
  for (const worker of chat.finished) {
    const at = worker.settledUndated ? 0 : knownTime(worker.settledAt)
    if (at === 0) {
      return 0
    }
    settledAt = Math.max(settledAt, at)
  }
  return Math.max(knownTime(chat.lastActiveAt), knownTime(chat.turnDone?.at), settledAt)
}

export type OlderBotChatHolds<T> = {
  /** When each chat tab was last focused, by the session id it shows (the chat's, or its successor's after /clear). */
  focusedAt: ReadonlyMap<string, number>
  /** Session ids held whatever their timestamps: the tab in front, a Reveal current target. */
  heldSessionIds: ReadonlySet<string>
  /** Workspaces held wherever they sit, by id: live, waiting on the owner, open, revealed. */
  heldLineIds: ReadonlySet<string>
  /** Every chat of the read, listed or not (no tab, closed): their shown workers are claims and host
   *  evidence for a shared workspace id. Holds only ever apply to the listed chats. */
  readChats: readonly BotChatTreeChat[]
  /** Every workspace of the bot, not only the paged ones shown, and the chat each sits under. */
  workspaces: readonly T[]
  workspaceChats: Readonly<Record<string, string>>
  childrenOf: (line: T) => readonly T[]
  /** A workspace's identity across hosts: two hosts can publish the same id. */
  identityOf: (line: T) => string
}

/** Infinity holds a priority row. Zero admits a quiet side chat to count-based paging.
 * Other sources keep the day after last activity or last focus as their deadline. */
export function botSidebarChatFoldTimes<T extends { id: string }>(
  chats: readonly BotChatTreeChat[],
  holds: OlderBotChatHolds<T>
): Map<string, number> {
  // Every line under every root (unclaimed ones too), once per host-qualified identity, with its
  // children: lineage can repeat or loop, so holds then travel back up from each held line to every line
  // that reaches it, rather than being cached part-way through a walk.
  const lines = new Map<string, T>()
  const parents = new Map<string, Set<string>>()
  const pending: T[] = [...holds.workspaces]
  for (let line = pending.pop(); line !== undefined; line = pending.pop()) {
    const identity = holds.identityOf(line)
    if (lines.has(identity)) {
      continue
    }
    lines.set(identity, line)
    for (const child of holds.childrenOf(line)) {
      const childIdentity = holds.identityOf(child)
      parents.set(childIdentity, (parents.get(childIdentity) ?? new Set()).add(identity))
      pending.push(child)
    }
  }
  const reachesHeld = new Set<string>()
  const upward = [...lines].filter(([, line]) => holds.heldLineIds.has(line.id)).map(([id]) => id)
  for (let identity = upward.pop(); identity !== undefined; identity = upward.pop()) {
    if (!reachesHeld.has(identity)) {
      reachesHeld.add(identity)
      upward.push(...(parents.get(identity) ?? []))
    }
  }
  // An id two physical workspaces share (twins on two hosts) maps to the one chat that ran there last,
  // so which chat owns which twin can't be told. Two hosts are seen either as two listed workspaces or as
  // the read's workers naming the id on two hosts, any chat's (one with no row of its own too). Then
  // every chat that claims the id holds: the one it maps to, and every chat with a worker the read shows
  // there, a row whose record couldn't be read included (it claims, but names no host). One workspace
  // reused by several chats (one host) is not ambiguous: the earlier chats may fold.
  const lineIdentitiesById = new Map<string, Set<string>>()
  for (const [identity, line] of lines) {
    addTo(lineIdentitiesById, line.id, identity)
  }
  const workerHostsById = new Map<string, Set<string>>()
  const claimants = new Map<string, Set<string>>()
  for (const chat of holds.readChats) {
    for (const worker of [...chat.running, ...chat.finished]) {
      if (worker.worktreeId) {
        addTo(workerHostsById, worker.worktreeId, workerHost(worker))
      }
      const claimed = worker.worktreeId ?? worker.placedWorktreeId
      if (claimed) {
        addTo(claimants, claimed, chat.chatId)
      }
    }
  }
  const sharedIds = new Set(
    [...lineIdentitiesById, ...workerHostsById]
      .filter(([, hosts]) => hosts.size > 1)
      .map(([id]) => id)
  )
  const heldChats = new Set<string>()
  for (const id of sharedIds) {
    claimants.get(id)?.forEach((chatId) => heldChats.add(chatId))
  }
  for (const root of holds.workspaces) {
    const chatId = holds.workspaceChats[root.id]
    if (chatId === undefined || heldChats.has(chatId)) {
      continue
    }
    if (reachesHeld.has(holds.identityOf(root)) || treeHasId(root, sharedIds, holds)) {
      heldChats.add(chatId)
    }
  }
  const times = new Map<string, number>()
  for (const chat of chats) {
    const ids = chat.liveSessionId ? [chat.chatId, chat.liveSessionId] : [chat.chatId]
    const ordinary = isOrdinaryBotChat(chat)
    const datedAt = ordinary ? 0 : settledChatDatedAt(chat)
    const focusedAt = Math.max(0, ...ids.map((id) => knownTime(holds.focusedAt.get(id))))
    const held =
      chat.origin === 'home' ||
      chatIsGoing(chat) ||
      (chat.tasks?.length ?? 0) > 0 ||
      (chat.requests?.length ?? 0) > 0 ||
      (ordinary ? chat.unread || chat.unseen || chat.running.length > 0 : datedAt === 0) ||
      chat.negotiation !== undefined ||
      heldChats.has(chat.chatId) ||
      ids.some((id) => holds.heldSessionIds.has(id))
    times.set(
      chat.chatId,
      held
        ? Number.POSITIVE_INFINITY
        : ordinary
          ? 0
          : Math.max(datedAt, focusedAt) + OLDER_BOT_CHAT_AGE_MS
    )
  }
  return times
}

function addTo(map: Map<string, Set<string>>, key: string, value: string): void {
  map.set(key, (map.get(key) ?? new Set()).add(value))
}

/** The host a worker's record places it on: a paired server by id, else where it sits relative to the
 *  host that answered (an older host names neither: the answering one). */
function workerHost(worker: BotChatTreeWorker): string {
  return worker.hostId ?? worker.host ?? 'local'
}

/** Whether any line in the root's tree has one of these ids; nothing to walk when there are none. */
function treeHasId<T extends { id: string }>(
  root: T,
  ids: ReadonlySet<string>,
  holds: Pick<OlderBotChatHolds<T>, 'childrenOf' | 'identityOf'>
): boolean {
  if (ids.size === 0) {
    return false
  }
  const seen = new Set<string>()
  const pending = [root]
  for (let line = pending.pop(); line !== undefined; line = pending.pop()) {
    const identity = holds.identityOf(line)
    if (!seen.has(identity)) {
      seen.add(identity)
      if (ids.has(line.id)) {
        return true
      }
      pending.push(...holds.childrenOf(line))
    }
  }
  return false
}

export type OlderBotSidebarChats<T> = {
  recent: BotSidebarChatView<T>[]
  older: BotSidebarChatView<T>[]
}

export type BotChatPositions = {
  recent: readonly string[]
  older: readonly string[]
}

/** Keep the same keyed rows in place while the list holds focus or the pointer. Always take
 * fresh row contents and drop missing IDs immediately, even while a menu is open. */
function keepPositions<T>(
  split: OlderBotSidebarChats<T>,
  previous: BotChatPositions,
  expanded: boolean
): OlderBotSidebarChats<T> {
  const remaining = new Map([...split.recent, ...split.older].map((v) => [v.chat.chatId, v]))
  const take = (id: string) => {
    const view = remaining.get(id)
    remaining.delete(id)
    return view ? [view] : []
  }
  const recent = previous.recent.flatMap(take)
  const older = expanded ? previous.older.flatMap(take) : []
  for (const view of split.recent) {
    recent.push(...take(view.chat.chatId))
  }
  for (const view of split.older) {
    older.push(...take(view.chat.chatId))
  }
  return older.length === 1 ? { recent: [...recent, ...older], older: [] } : { recent, older }
}

/** Home, pins and attention never consume the quiet budget. Preserve the host's order
 * inside priority tiers. Exactly one excess row costs as much space as the toggle. */
export function splitOlderBotSidebarChats<T>(
  views: readonly BotSidebarChatView<T>[],
  foldTimes: ReadonlyMap<string, number>,
  now: number,
  keepFoldedOnly: ReadonlySet<string> | null,
  pins?: ReadonlySet<string>,
  positions?: BotChatPositions,
  expanded = false
): OlderBotSidebarChats<T> {
  const front: BotSidebarChatView<T>[] = []
  const priority: BotSidebarChatView<T>[] = []
  const quiet: BotSidebarChatView<T>[] = []
  const due = new Set<string>()
  for (const view of views) {
    const chat = view.chat
    const at = foldTimes.get(chat.chatId) ?? Number.POSITIVE_INFINITY
    if (chat.origin === 'home' || (pins && isPinnedKey(pins, chat.chatId, [chat.liveSessionId]))) {
      front.push(view)
    } else if (isOrdinaryBotChat(chat) && Number.isFinite(at)) {
      quiet.push(view)
    } else {
      priority.push(view)
      if (
        Number.isFinite(now) &&
        at <= now &&
        (!keepFoldedOnly || keepFoldedOnly.has(chat.chatId))
      ) {
        due.add(chat.chatId)
      }
    }
  }
  quiet.sort((a, b) => knownTime(b.chat.lastActiveAt) - knownTime(a.chat.lastActiveAt))
  for (const view of quiet.slice(QUIET_CHAT_LIMIT)) {
    if (!keepFoldedOnly || keepFoldedOnly.has(view.chat.chatId)) {
      due.add(view.chat.chatId)
    }
  }
  const ordered = [...front, ...priority, ...quiet]
  const split =
    due.size < OLDER_BOT_CHATS_MIN
      ? { recent: ordered, older: [] }
      : {
          recent: ordered.filter((v) => !due.has(v.chat.chatId)),
          older: ordered.filter((v) => due.has(v.chat.chatId))
        }
  return positions ? keepPositions(split, positions, expanded) : split
}
