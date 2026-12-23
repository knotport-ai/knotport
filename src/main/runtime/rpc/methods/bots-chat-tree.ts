import { SHARE_BY_BOT, SHARE_SCOPED } from '../../../../shared/bots/bot-share-rpc-methods'
import {
  BotChatSearch,
  BotChatsOwn,
  BotChatTreeRead,
  type BotChatTreeParams
} from '../../../../shared/rpc-contract/bots-params'
import type { BotChatTreeRead as BotChatTreeAnswer } from '../../../../shared/bots/bot-chat-tree'
import {
  readSharedBotChatTreeParts,
  runtimeBotChatTreeHost,
  type BotChatTreeParts
} from '../../../bots/bot-chat-tree-host'
import { readBotOwnWork } from '../../../bots/bot-own-chat-panes'
import { runtimeBotChatSearchHost, searchBotChats } from '../../../bots/bot-chat-search-host'
import { defineMethod } from '../core'
import {
  botChatsOfPerson,
  botShareScopeOf,
  withBotChatPeople
} from '../../../bots/team-share/bot-share-chats'
import { botShareScopedView, hostOwnerName } from '../../../bots/team-share/bot-share-scoped-view'
import {
  botChatTreeForViewer,
  hostChatId,
  type BotChatTreeViewer
} from '../../../bots/bot-chat-tree-viewer'
import type { RpcContext } from '../core'
import type { BotChatHostWork } from '../../../bots/team-share/bot-share-chats'
import {
  withBotChatActivity,
  type BotChatActivitySources
} from '../../../bots/bot-chat-activity-host'
import { runtimeBotGroups } from '../../../bots/bot-group-runtime'
import type { KnotportRuntimeService } from '../../knotport-runtime'

/** Each Home's person and every Dispatch under each chat, by host chat id, as the host tree has them. */
function hostWorkOf(parts: BotChatTreeParts): BotChatHostWork {
  const dispatches = new Map<string, string[]>()
  for (const { chatId, dispatch } of parts.placed) {
    dispatches.set(chatId, [...(dispatches.get(chatId) ?? []), dispatch.id])
  }
  return {
    homes: new Map(
      parts.tree.chats.flatMap((chat) =>
        chat.whoseHome ? [[chat.chatId, chat.whoseHome] as const] : []
      )
    ),
    dispatches
  }
}

/** Who reads an agent's chats: the owner, or a teammate, who reaches every chat as the owner does
 *  (teammate-rules.ts, rule 1); only Homes and read marks read differently. */
function chatTreeViewerOf(
  context: Pick<RpcContext, 'callerScope'>
): Omit<BotChatTreeViewer, 'bot'> {
  const share = botShareScopeOf(context)
  if (!share) {
    return { person: 'owner' }
  }
  // Their view of the owner's own workspace reads his tree, as a view of a teammate's reads theirs.
  return share.viewsOwnerList
    ? { person: 'owner', ownerName: hostOwnerName(), teammateReads: true }
    : { person: { accountId: share.accountId }, ownerName: hostOwnerName() }
}

function activitySources(runtime: KnotportRuntimeService): BotChatActivitySources {
  return {
    bots: () => runtime.bots.list(),
    items: () => runtime.botItems.openedStore(),
    automations: () => runtime.listAutomationsForScope().automations,
    db: () => runtime.getOrchestrationDb(),
    groups: () => runtimeBotGroups(runtime).store.list(),
    peerChats: async (botId) => (await readSharedBotChatTreeParts(runtime, { botId })).tree
  }
}

/** `bots.chatTree`'s answer for whoever calls. */
export async function readBotChatTreeFor(
  params: BotChatTreeParams,
  context: RpcContext
): Promise<BotChatTreeAnswer> {
  const { runtime } = context
  runtime.bots.assertEnabled()
  const bot = runtime.bots.list().find((entry) => entry.id === params.botId)
  const viewer = { ...chatTreeViewerOf(context), bot: bot ?? {} }
  const read =
    params.chatId === undefined
      ? params
      : { ...params, chatId: hostChatId(params.chatId, viewer.person) }
  const parts = await readSharedBotChatTreeParts(runtime, read)
  const page = params.chatId !== undefined
  const view = withBotChatPeople(
    runtime,
    bot,
    botChatTreeForViewer(parts.tree, viewer, { page }),
    viewer.person,
    hostWorkOf(parts)
  )
  // A page is one chat's finished workers: it says nothing of what the chat does now.
  return page || !bot
    ? view
    : withBotChatActivity(activitySources(runtime), bot, view, {
        rootOf: parts.rootOf,
        hostChatIdOf: (chatId) => hostChatId(chatId, viewer.person),
        owner: viewer.person === 'owner' && !viewer.teammateReads,
        viewerAccount: viewer.person === 'owner' ? null : viewer.person.accountId
      })
}

export const BOT_CHAT_TREE_METHODS = [
  defineMethod({
    name: 'bots.chatTree',
    permission: 'workspace',
    share: SHARE_BY_BOT,
    params: BotChatTreeRead,
    handler: readBotChatTreeFor
  }),
  // Each bot's own side chats, pane and title, so its row's line says what any of them is doing.
  // A host that can't tell refuses rather than answer none: a client treats none as none of the
  // person's, and would keep a chat of theirs from going unread.
  defineMethod({
    name: 'bots.chats.own',
    permission: 'workspace',
    share: SHARE_SCOPED,
    params: BotChatsOwn,
    handler: async (params, context) => {
      context.runtime.bots.assertEnabled()
      const host = runtimeBotChatTreeHost(context.runtime)
      const share = botShareScopedView(context)?.['bots.chats.own']
      // Only the reader's own chats, and every piece of others' work, so status counts only theirs.
      return readBotOwnWork(host, share?.botIds ?? params.botIds, {
        reader: share?.reader ?? 'owner',
        sources: context.runtime
      })
    }
  }),
  defineMethod({
    name: 'bots.chats.search',
    permission: 'workspace',
    share: SHARE_BY_BOT,
    params: BotChatSearch,
    handler: async (params, context) => {
      context.runtime.bots.assertEnabled()
      const viewer = chatTreeViewerOf(context)
      const bot = context.runtime.bots.list().find((entry) => entry.id === params.botId)
      const host = runtimeBotChatSearchHost(context.runtime)
      // The same tree read the search makes (`recentBotChatTreeParts` keeps it), for its Homes.
      const work = await host
        .treeParts(params.botId)
        .then(hostWorkOf)
        .catch(() => undefined)
      return withBotChatPeople(
        context.runtime,
        bot,
        await searchBotChats(
          host,
          params,
          viewer,
          botChatsOfPerson(context.runtime, bot, viewer.person, params.person, work)
        ),
        viewer.person,
        work
      )
    }
  })
]
