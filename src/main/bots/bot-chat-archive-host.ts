// A chat archive edit checked against the bot's host: a client asks, the host decides. An automatic
// archive only takes a chat that is still idle, untouched since its client looked, past the idle
// period on this host's clock, without a tab here and without an open item, Planned and snoozed ones
// included. What the host can't prove (no tab inventory, an items read that fails or is cut short)
// archives nothing.
import { BOT_ITEM_OPEN_STATUSES } from '../../shared/bots/bot-items'
import type { BotChatHostTree } from '../../shared/bots/bot-chat-tree-model'
import type { ChatGroupEdit } from '../../shared/rpc-contract/bot-chat-topic-params'
import { InvalidArgumentError } from '../runtime/rpc/core'
import type { BotItemsRemote } from './bot-items-ops'
import type { ChatArchiveEdit } from './bot-chat-archive-edits'
import type { ChatGroupArchiveEdit } from './bot-chat-group-archive-edits'

export type ChatArchiveChange = Extract<
  ChatGroupEdit,
  {
    action:
      | 'archive'
      | 'unarchive'
      | 'archiveMany'
      | 'unarchiveMany'
      | 'archiveGroup'
      | 'unarchiveGroup'
      | 'autoArchive'
  }
>

export function isChatArchiveChange(change: ChatGroupEdit): change is ChatArchiveChange {
  return (
    change.action === 'archive' ||
    change.action === 'unarchive' ||
    change.action === 'archiveMany' ||
    change.action === 'unarchiveMany' ||
    change.action === 'archiveGroup' ||
    change.action === 'unarchiveGroup' ||
    change.action === 'autoArchive'
  )
}

/** Open items read at most; a bot with more archives nothing automatically. */
const OPEN_ITEMS_READ = 2000

/** The chats (by /clear root) an open item of the bot names, its own chat or the one that made it;
 *  null when that can't be told. */
export async function botOpenItemChats(
  store: Pick<BotItemsRemote, 'list'> | null,
  botId: string,
  rootOf: (sessionId: string) => string
): Promise<ReadonlySet<string> | null> {
  if (!store) {
    // No items file: no items.
    return new Set()
  }
  try {
    const { items, counts } = await store.list({
      botId,
      statuses: BOT_ITEM_OPEN_STATUSES,
      limit: OPEN_ITEMS_READ
    })
    const total = BOT_ITEM_OPEN_STATUSES.reduce((sum, status) => sum + (counts[status] ?? 0), 0)
    if (total > items.length) {
      return null
    }
    return new Set(
      items.flatMap((item) =>
        [item.chatId, item.madeBy?.chatId].flatMap((id) => (id ? [rootOf(id)] : []))
      )
    )
  } catch (error) {
    console.error('[bots] could not read open items before archiving chats:', error)
    return null
  }
}

export async function botChatArchiveEdit(input: {
  change: ChatArchiveChange
  tree: BotChatHostTree
  rootOf: (sessionId: string) => string
  /** The bot's open ordinary side chats, by root: the only ones an archive takes. */
  archivable: ReadonlySet<string>
  openItemChats: () => Promise<ReadonlySet<string> | null>
  now: number
}): Promise<ChatArchiveEdit | ChatGroupArchiveEdit> {
  const { change, tree, rootOf, archivable, now } = input
  const byRoot = new Map(tree.chats.map((chat) => [chat.chatId, chat]))
  const root = (chatId: string): string => rootOf(chatId.replace(/^chat:/, ''))
  // Open, idle side chats of this bot; anything else stays where it is.
  const idle = (id: string): boolean => {
    const chat = byRoot.get(id)
    return Boolean(chat && archivable.has(id) && chat.live === 'idle' && chat.runningTotal === 0)
  }
  if (change.action === 'unarchiveGroup') {
    return {
      kind: 'unarchiveGroup',
      groupId: change.id,
      ...(change.chatIds ? { roots: change.chatIds.map(root) } : {})
    }
  }
  if (change.action === 'archiveGroup') {
    const ids = [...new Set(change.chatIds.map(root))]
    return {
      kind: 'archiveGroup',
      groupId: change.id,
      chats: ids.flatMap((id) => {
        const chat = byRoot.get(id)
        return chat && idle(id) ? [{ root: id, activeAt: chat.lastActiveAt }] : []
      }),
      // A chat the host would not archive stays in the sidebar like a pinned one.
      kept: [...change.keep.map(root), ...ids.filter((id) => !idle(id) && byRoot.has(id))]
    }
  }
  if (change.action === 'unarchive') {
    return { kind: 'unarchive', root: root(change.chatId) }
  }
  if (change.action === 'archive') {
    const id = root(change.chatId)
    const chat = byRoot.get(id)
    if (!chat || !archivable.has(id)) {
      throw new InvalidArgumentError('Expected an open side chat of this bot')
    }
    return { kind: 'archive', root: id, activeAt: chat.lastActiveAt }
  }
  if (change.action === 'unarchiveMany') {
    return { kind: 'unarchiveMany', roots: [...new Set(change.chatIds.map(root))] }
  }
  if (change.action === 'archiveMany') {
    const seen = new Set<string>()
    const chats: { root: string; activeAt: number }[] = []
    for (const chatId of change.chatIds) {
      const id = root(chatId)
      if (seen.has(id)) {
        continue
      }
      seen.add(id)
      const chat = byRoot.get(id)
      if (chat && archivable.has(id) && chat.live === 'idle' && chat.runningTotal === 0) {
        chats.push({ root: id, activeAt: chat.lastActiveAt })
      }
    }
    return { kind: 'archiveMany', chats }
  }
  const current = new Map(
    tree.chats.map((chat) => [chat.chatId, archivable.has(chat.chatId) ? chat.lastActiveAt : null])
  )
  const open = tree.tabsUnavailable ? null : await input.openItemChats()
  const chats = !open
    ? []
    : change.chats.flatMap(({ chatId, activeAt }) => {
        const id = root(chatId)
        const chat = byRoot.get(id)
        return chat &&
          archivable.has(id) &&
          chat.live === 'idle' &&
          chat.runningTotal === 0 &&
          chat.tab !== true &&
          chat.lastActiveAt <= activeAt &&
          chat.lastActiveAt <= now - change.idleMs &&
          !open.has(id)
          ? [{ root: id, activeAt: chat.lastActiveAt }]
          : []
      })
  return { kind: 'auto', idleMs: change.idleMs, chats, current }
}
