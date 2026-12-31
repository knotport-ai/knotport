// What a bot's worker rows are called: the open item a worker is on, by number and title, else the
// worker's own task; a workspace a person named keeps that name.
import { getRuntimePathBasename } from '../file-access/cross-platform-path'
import type { Worktree } from '../worktree/types'
import type { ChatTask } from './bot-chat-tasks'
import type { BotChatTreeWorker } from './bot-chat-worker'
import { formatBotItemNumber } from './bot-items'

export type BotWorkerTitle = {
  /** The worker's own task. */
  own: string
  /** The open item it works on. */
  item?: Pick<ChatTask, 'number' | 'title'>
  /** Other rows of its chat work on the same item, so its own task tells them apart. */
  shared?: true
}

/** A worker's task, or what it touched or says when its title is only a placeholder. */
export function botWorkerOwnTitle(worker: BotChatTreeWorker): string {
  if (
    worker.branch ||
    !/^(?:task[_:-]\S+|new project(?: \d+)?|worker(?: \d+)?|)$/i.test(worker.title.trim())
  ) {
    return worker.title
  }
  return worker.files?.[0] || worker.progressNote?.trim() || worker.summary?.trim() || worker.title
}

/** '#12 Fix the import'; '#12 Check the parser · Fix the import' when the row needs a name of its own. */
export function botWorkerTitleText(
  title: BotWorkerTitle,
  /** The name a person gave its workspace. */
  workspaceName: string | null = null
): string {
  const { item } = title
  const own = workspaceName ?? title.own.trim()
  if (!item) {
    return own
  }
  const number = formatBotItemNumber(item.number)
  const named = workspaceName !== null || title.shared === true
  return named && own && own !== item.title
    ? `${number} ${own} · ${item.title}`
    : `${number} ${item.title}`
}

type NamedWorkspace = Pick<Worktree, 'displayName' | 'displayNameMode' | 'path' | 'branch'>

/** Agents name a workspace by its folder or branch, so any other fixed name is a person's. */
export function personWorkspaceName(workspace: NamedWorkspace): string | null {
  const name = workspace.displayName.trim()
  return name !== '' &&
    workspace.displayNameMode !== 'automatic' &&
    name !== getRuntimePathBasename(workspace.path) &&
    name !== workspace.branch.replace(/^refs\/heads\//, '')
    ? name
    : null
}
