// Which chat each of a bot's workspaces sits under, for `bots.chatTree`.
import type { BotChatTreeRead } from './bot-chat-tree'
import type { BotChatTreeExtra, BotChatTreePlaced } from './bot-chat-tree-model'

/** Each workspace under the chat of its newest Dispatch. One no Dispatch ran in sits under Home, and is
 *  named in `workspacesWithoutWorkers` unless an agent of its own works for the bot there. */
export function botWorkspaceChats(
  placed: readonly BotChatTreePlaced[],
  extras: readonly BotChatTreeExtra[],
  home: string,
  homeWorkspaceIds: readonly string[] = []
): Required<Pick<BotChatTreeRead, 'workspaceChats' | 'workspacesWithoutWorkers'>> {
  const newest = new Map<string, { chatId: string; at: number }>()
  const consider = (worktreeId: string | null | undefined, chatId: string, at: number): void => {
    const current = worktreeId ? newest.get(worktreeId) : undefined
    if (worktreeId && (!current || current.at < at)) {
      newest.set(worktreeId, { chatId, at })
    }
  }
  for (const { dispatch, chatId } of placed) {
    consider(dispatch.worktreeId, chatId, dispatch.at)
  }
  // A workspace a Dispatch ran in stays with that Dispatch's chat, whatever else works there later.
  const placedWorktrees = new Set(newest.keys())
  for (const extra of extras) {
    if (!placedWorktrees.has(extra.worker.worktreeId ?? '')) {
      consider(extra.worker.worktreeId, home, extra.at)
    }
  }
  const map: Record<string, string> = {}
  for (const worktreeId of homeWorkspaceIds) {
    map[worktreeId] = home
  }
  for (const [worktreeId, { chatId }] of newest) {
    map[worktreeId] = chatId
  }
  return {
    workspaceChats: map,
    workspacesWithoutWorkers: homeWorkspaceIds.filter((worktreeId) => !newest.has(worktreeId))
  }
}
