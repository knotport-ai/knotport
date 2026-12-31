// A bot's chats in the host list, from the model the desktop sidebar draws: each chat that replies,
// waits on the owner or is unread, and Home Chat once it has workers (the bot's row opens Home
// itself), then (while it is open) its workers' lines and their paging.
import {
  botChatFoldKey,
  chatIsGoing,
  type BotChatFold,
  type BotChatTreeChat
} from '../../../src/shared/bots/bot-chat-tree'
import type { BotWorkspaceNesting } from '../../../src/shared/bots/bot-chat-lines'
import {
  buildBotSidebarTree,
  type BotSidebarChatView
} from '../../../src/shared/bots/bot-sidebar-tree'
import { composeWorktreeHostIdentity } from '../../../src/shared/worktree/host-qualified-identity'
import type { WorkspaceListItem, Worktree } from '../worktree/workspace-list/workspace-list-types'
import type { ExecutionHostId } from '../../../src/shared/execution-host/execution-host'
import type { MobileBotChatLineFacts } from './host-bot-row-facts'
import { rowHasAgentAtWork, type HostBotWorkerBranch } from './host-bot-worker-lines'
import type { HostBotChatTree } from './bot-chat-tree-reads'

/** A chat the list shows under its bot: one that needs a look now, its own turn or an agent at work
 *  under it, or Home Chat holding workers, which fold under it as any chat's do. Home alone is the
 *  bot's own row. */
function listsUnderBot(
  chat: BotChatTreeChat,
  { hasWorkers, hasLiveAgent }: { hasWorkers: boolean; hasLiveAgent: boolean }
): boolean {
  if (chat.origin === 'home') {
    return hasWorkers && !chat.closed
  }
  return chatIsGoing(chat) || hasLiveAgent || chat.unread || chat.unseen === true
}

/** One workspace of a branch, with those right under it; `order` is its place in the branch's list. */
type BranchLine = { id: string; line: WorkspaceListItem; order: number; children: BranchLine[] }

/** A branch as its first line and the rest nested as the bot's lineage has them. */
function branchLines({ lines, parents }: HostBotWorkerBranch): BranchLine[] {
  const nodes = lines.map((line, order): BranchLine => ({
    id: line.row.worktreeId,
    line,
    order,
    children: []
  }))
  nodes.slice(1).forEach((node) => nodes[parents?.[node.order] ?? 0]!.children.push(node))
  return nodes.slice(0, 1)
}

function lineNesting(
  bot: ExecutionHostId,
  hostOf: (row: Worktree) => ExecutionHostId,
  now: number
): BotWorkspaceNesting<BranchLine> {
  return {
    childrenOf: ({ children }) => children,
    identityOf: ({ line }) => composeWorktreeHostIdentity(hostOf(line.row), line.row.worktreeId),
    hosts: { bot, of: ({ line }) => hostOf(line.row) },
    hasLiveAgent: ({ line }) => rowHasAgentAtWork(line.row, now)
  }
}

/** The bot's chat rows and their lines; null while it has no chats read (an older host, or not yet),
 *  so the bot keeps its flat workspace lines. */
export function hostBotChatItems(args: {
  tree: HostBotChatTree | undefined
  /** The bot's shown workers in the list's order, placed (host pills, dimming). */
  branches: readonly HostBotWorkerBranch[]
  /** The bot's home row, which its chat and paging rows are drawn over. */
  home: WorkspaceListItem
  /** Each row's host, the bot's own for its home: a workspace's id can repeat on another. */
  hostOf: (row: Worktree) => ExecutionHostId
  hostKey: string
  botId: string
  folds: Readonly<Record<string, BotChatFold>>
  steps: Readonly<Record<string, number>>
  dimmed: boolean
}): WorkspaceListItem[] | null {
  const { tree, home, hostKey, botId } = args
  if (!tree || tree.chats.length === 0) {
    return null
  }
  const botHostId = args.hostOf(home.row)
  const homeIdentity = composeWorktreeHostIdentity(botHostId, home.row.worktreeId)
  const dim = args.dimmed ? { dimmed: true as const } : {}
  const keyOf = (chatId: string) => botChatFoldKey(hostKey, botId, chatId)
  const view = buildBotSidebarTree({
    chats: tree.chats,
    workspaces: args.branches.flatMap(branchLines),
    workspaceChats: tree.workspaceChats,
    workspacesWithoutWorkers: tree.workspacesWithoutWorkers,
    nesting: lineNesting(botHostId, args.hostOf, Date.now()),
    policy: 'mobile',
    includeChatBody: false,
    foldOf: (chatId) => args.folds[keyOf(chatId)],
    stepsOf: (chatId) => args.steps[keyOf(chatId)] ?? 0,
    isOpenLine: ({ line }) => line.row.isActive === true
  })
  const lineItems = (
    root: BranchLine,
    chatView?: Pick<BotSidebarChatView<BranchLine>, 'titles' | 'leads'>
  ): WorkspaceListItem[] => {
    const note: MobileBotChatLineFacts['note'] = view.notes.get(view.identityOf(root))
    return view
      .linesOf(root)
      .toSorted((a, b) => Number(b === root) - Number(a === root) || a.order - b.order)
      .map((drawn) => {
        const { line } = drawn
        const identity = view.identityOf(drawn)
        const title = chatView?.titles.lines[identity]
        const worker = chatView?.leads[identity]
        return {
          row: line.row,
          view: {
            ...line.view,
            botChatLine: {
              depth: drawn === root ? 1 : 2,
              ...(title ? { title } : {}),
              ...(worker ? { opens: { worker, botHostId: home.row.hostId } } : {}),
              // The note is the worker's own; its children carry none.
              ...(drawn === root && note ? { note } : {})
            }
          }
        }
      })
  }
  const items: WorkspaceListItem[] = []
  // Lines of the chats left out lead, so none reads as a listed chat's.
  const leftOut: WorkspaceListItem[] = []
  for (const chatView of view.chats) {
    const { chat } = chatView
    const holds = {
      hasWorkers: chatView.lines.length > 0 || chatView.workers.length > 0,
      hasLiveAgent: view.liveAgentChatIds.has(chat.chatId)
    }
    if (!listsUnderBot(chat, holds)) {
      // A chat left out (a quiet one) still lists its live and open workers, flat under the bot,
      // so one waiting on you can be reached.
      for (const branch of chatView.lines) {
        if (
          view.liveRoots.has(branch) ||
          view.linesOf(branch).some(({ line }) => line.row.isActive)
        ) {
          leftOut.push(...lineItems(branch, chatView))
        }
      }
      continue
    }
    items.push({
      row: home.row,
      view: {
        sectionListKey: `bot-chat:${homeIdentity}:${chat.chatId}`,
        botChat: {
          hostKey,
          botId,
          chat,
          foldable: chatView.foldable,
          open: chatView.open,
          trailing: chatView.trailing
        },
        ...dim
      }
    })
    if (!chatView.open) {
      continue
    }
    for (const branch of chatView.lines) {
      items.push(...lineItems(branch, chatView))
    }
    for (const worker of chatView.workers) {
      items.push({
        row: home.row,
        view: {
          sectionListKey: `bot-chat-worker:${homeIdentity}:${chat.chatId}:${worker.key}`,
          botChatWorker: {
            botName: home.row.displayName,
            worker,
            title: chatView.titles.workers[worker.key]
          },
          ...dim
        }
      })
    }
    if (chatView.paging || chatView.steps > 0) {
      items.push({
        row: home.row,
        view: {
          sectionListKey: `bot-chat-paging:${homeIdentity}:${chat.chatId}`,
          botChatPaging: {
            stepsKey: keyOf(chat.chatId),
            steps: chatView.steps,
            paging: chatView.paging
          },
          ...dim
        }
      })
    }
  }
  for (const branch of view.stray) {
    items.push(...lineItems(branch))
  }
  return [...leftOut, ...items]
}
