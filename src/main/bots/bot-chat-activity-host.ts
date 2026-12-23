// `bots.chatTree`'s activity, read on the bot's host: each chat's line, a row per open item with its
// workers, the questions the owner's other bots sent it, whether its other side is the reader's own;
// and the group rooms the bot is in.
import type { Bot } from '../../shared/bot-types'
import {
  baseSharedBotSessionId,
  botGroupRoomMembers,
  type BotGroup
} from '../../shared/bots/bot-group'
import {
  botChatTreeWorkerIsWorking,
  type BotChatTreeChat,
  type BotChatTreeRead
} from '../../shared/bots/bot-chat-tree'
import {
  pickChatActivity,
  type BotChatTreeGroup,
  type ChatActivityFacts,
  type ChatCounterpart
} from '../../shared/bots/bot-chat-activity'
import { chatTasksOf, type NegotiationParty } from '../../shared/bots/bot-chat-tasks'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { BotItemsRemote } from './bot-items-ops'
import type { BotItemAutomations } from './bot-items-link-join'
import {
  chatOfMailbox,
  readBotHandoffLinks,
  readBotRequests,
  readChatItems,
  readDispatchLineage
} from './bot-chat-activity-reads'
import { readChatTaskHandoffs, type PeerBotChats } from './bot-chat-handoffs'

export type BotChatActivitySources = {
  bots: () => readonly Bot[]
  /** Null before this profile has an items file. */
  items: () => Pick<BotItemsRemote, 'chatActivityItems'> | null
  automations?: BotItemAutomations
  db: () => OrchestrationDb
  groups: () => readonly BotGroup[]
  /** Another of this host's bots' chats, for the workers on a task handed to it. */
  peerChats?: (botId: string) => Promise<PeerBotChats>
}

export type BotChatActivityRead = {
  /** The chat a session belongs to, as the tree names it. */
  rootOf: (sessionId: string) => string
  /** The host's id of a chat the read names. */
  hostChatIdOf: (chatId: string) => string
  /** The owner reads it: only they see the bot's group rooms. */
  owner: boolean
  /** The teammate reading, by account; null for the owner. */
  viewerAccount: string | null
}

type ChatWithFacts = { chat: BotChatTreeChat; facts: ChatActivityFacts }

/** The bot's groups, each from its sessions in the group's rooms; a room's own turn talks with the
 *  room's other members. */
function groupRows(
  groups: readonly BotGroup[],
  botId: string,
  byHostChat: ReadonlyMap<string, ChatWithFacts>,
  names: ReadonlyMap<string, string>,
  rootOf: (sessionId: string) => string
): BotChatTreeGroup[] {
  return groups
    .flatMap((group): BotChatTreeGroup[] => {
      const sessions = [group, ...(group.threads ?? [])].flatMap((room) =>
        room.members.filter((member) => member.botId === botId).map((member) => member.sessionId)
      )
      if (sessions.length === 0) {
        return []
      }
      const rooms = sessions
        .flatMap((sessionId) => byHostChat.get(rootOf(sessionId)) ?? [])
        .toSorted((a, b) => b.chat.lastActiveAt - a.chat.lastActiveAt)
      const present: ChatCounterpart[] = [
        ...group.members.flatMap((member): ChatCounterpart[] => {
          const name = names.get(member.botId)
          return member.botId !== botId && name !== undefined
            ? [{ kind: 'bot', botId: member.botId, name }]
            : []
        }),
        ...(group.remoteMembers ?? []).map((member): ChatCounterpart => ({
          kind: 'bot',
          botId: member.botId,
          name: member.name
        }))
      ]
      const waitingRooms = rooms.filter(({ chat }) => chat.live === 'needs-you').length
      const replying = rooms.some(({ chat }) => chat.live === 'replying')
      const workers = rooms.flatMap(({ facts }) => facts.workers)
      const workingWorkspaces = new Map(
        workers.flatMap((worker) =>
          worker.worktreeId &&
          botChatTreeWorkerIsWorking(worker) &&
          (worker.host !== 'remote' || worker.hostId !== undefined)
            ? [
                [
                  JSON.stringify([worker.hostId, worker.worktreeId]),
                  { id: worker.worktreeId, hostId: worker.hostId }
                ] as const
              ]
            : []
        )
      )
      return [
        {
          groupId: group.id,
          name: group.name,
          lastActiveAt: rooms[0]?.chat.lastActiveAt ?? 0,
          live: waitingRooms > 0 ? 'needs-you' : replying ? 'replying' : 'idle',
          ...(workingWorkspaces.size > 0
            ? { workingWorkspaces: [...workingWorkspaces.values()] }
            : {}),
          activity: pickChatActivity({
            live: replying ? 'replying' : 'idle',
            workers,
            itemsWaiting: rooms.reduce((sum, { facts }) => sum + facts.itemsWaiting, waitingRooms),
            workingOn: rooms.find(({ facts }) => facts.workingOn !== null)?.facts.workingOn ?? null,
            asks: rooms.flatMap(({ facts }) => facts.asks),
            present,
            room: true
          })
        }
      ]
    })
    .toSorted((a, b) => b.lastActiveAt - a.lastActiveAt)
}

/** A chat's other side when it is not the reader's own: an outside thread's people, another person's
 *  Home, or a teammate it acts for. */
function negotiationOf(
  chat: BotChatTreeChat,
  viewerAccount: string | null
): NegotiationParty | null {
  if (chat.origin === 'slack' || chat.origin === 'linear' || chat.origin === 'github') {
    return { kind: 'thread', origin: chat.origin, place: chat.originLabel ?? null }
  }
  if (chat.homeOf !== undefined) {
    return { kind: 'person', name: chat.homeOf }
  }
  return chat.person && chat.person.accountId !== viewerAccount
    ? { kind: 'person', name: chat.person.name, accountId: chat.person.accountId }
    : null
}

/** The read with each chat's line, task rows, received requests and side, and, for the owner, the
 *  bot's groups. Activity never hides the chats: a read that fails leaves the read as it was. */
export async function withBotChatActivity(
  sources: BotChatActivitySources,
  bot: Bot,
  read: BotChatTreeRead,
  { rootOf, hostChatIdOf, owner, viewerAccount }: BotChatActivityRead
): Promise<BotChatTreeRead> {
  try {
    const names = new Map(sources.bots().map((entry) => [entry.id, entry.name]))
    const db = sources.db()
    const items = await readChatItems(
      sources.items(),
      bot.id,
      chatOfMailbox(db, rootOf),
      sources.automations
    )
    const { asks, requests } = readBotRequests(db, bot.id, rootOf, names)
    const workersOf = (chat: BotChatTreeChat) => [...chat.running, ...chat.finished]
    const linked = [...items.values()].some((own) =>
      own.some((item) => item.dispatchRefs.length > 0)
    )
    const lineage = readDispatchLineage(
      db,
      !linked
        ? []
        : read.chats.flatMap((chat) =>
            items.has(hostChatIdOf(chat.chatId))
              ? workersOf(chat).flatMap((worker) => worker.dispatchId ?? [])
              : []
          )
    )
    // Only the owner has every bot: anyone else sees the chats of the bots shared with them.
    const links = owner ? readBotHandoffLinks(db, bot.id, names) : null
    const handoffs = links
      ? await readChatTaskHandoffs(
          sources,
          db,
          links.given,
          new Set([...items.values()].flatMap((own) => own.map((item) => item.uid)))
        )
      : null
    const groups = owner ? sources.groups() : null
    const chatHostIds = new Set(read.chats.map((chat) => hostChatIdOf(chat.chatId)))
    const localRoomSessions = new Set(
      (groups ?? []).flatMap((group) =>
        botGroupRoomMembers(group).flatMap((room) => room.map((member) => rootOf(member.sessionId)))
      )
    )
    const orphanLocalItems = [...items.entries()].flatMap(([itemChatId, chatItems]) =>
      !chatHostIds.has(itemChatId) && localRoomSessions.has(baseSharedBotSessionId(itemChatId))
        ? chatItems
        : []
    )
    const byHostChat = new Map<string, ChatWithFacts>()
    const chats = read.chats.map((chat): BotChatTreeChat => {
      const hostId = hostChatIdOf(chat.chatId)
      const directOwn = items.get(hostId) ?? []
      const own =
        chat.origin === 'home' && !chat.closed && orphanLocalItems.length > 0
          ? [
              ...new Map(
                [...directOwn, ...orphanLocalItems].map((item) => [item.uid, item])
              ).values()
            ]
          : directOwn
      const chatAsks = asks.get(hostId) ?? []
      const facts: ChatActivityFacts = {
        live: chat.live,
        workers: chat.running,
        itemsWaiting: own.filter((item) => item.status === 'needs_you').length,
        workingOn: own.find((item) => item.status === 'working')?.title ?? null,
        asks: chatAsks,
        present: chat.person
          ? [{ kind: 'person', accountId: chat.person.accountId, name: chat.person.name }]
          : []
      }
      byHostChat.set(hostId, { chat, facts })
      const received = requests
        .get(hostId)
        ?.map((request) => (owner ? request : { ...request, canRoute: false }))
      const negotiation = negotiationOf(chat, viewerAccount)
      return {
        ...chat,
        activity: pickChatActivity(facts),
        ...(own.length > 0
          ? {
              tasks: chatTasksOf({
                items: own,
                workers: workersOf(chat),
                lineage,
                asks: chatAsks
              }).map((task) => {
                const given = handoffs?.get(task.uid)
                const from = links?.received.get(task.uid)
                return given || from
                  ? { ...task, ...(given ? { handoffs: given } : {}), ...(from ? { from } : {}) }
                  : task
              })
            }
          : {}),
        ...(received ? { requests: received } : {}),
        ...(negotiation ? { negotiation } : {})
      }
    })
    return {
      ...read,
      chats,
      ...(groups ? { groups: groupRows(groups, bot.id, byHostChat, names, rootOf) } : {})
    }
  } catch (error) {
    console.error('[bots] failed to read what the chats are doing:', error)
    return read
  }
}
