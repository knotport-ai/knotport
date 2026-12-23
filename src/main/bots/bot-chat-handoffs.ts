// The items this host's other bots hold for a bot's own tasks, with their workers: what the owner sees
// under a task that was handed on.
import type { BotChatTreeRead } from '../../shared/bots/bot-chat-tree'
import type { ChatTaskHandoff } from '../../shared/bots/bot-chat-task-handoff'
import type { ChatTask } from '../../shared/bots/bot-chat-tasks'
import { chatTasksOf } from '../../shared/bots/bot-chat-tasks'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { readChatItems, readDispatchLineage, type BotHandoffLinks } from './bot-chat-activity-reads'
import type { BotChatActivitySources } from './bot-chat-activity-host'

/** Another bot's chats, read without what their tasks handed on in turn. */
export type PeerBotChats = Pick<BotChatTreeRead, 'chats'>

/** Another bot's open items among `uids`, each with its workers wherever in that bot's chats they sit. */
async function peerTasks(
  sources: BotChatActivitySources,
  db: OrchestrationDb,
  botId: string,
  uids: ReadonlySet<string>
): Promise<{ task: ChatTask; workers: ChatTaskHandoff['workers'] }[]> {
  const byChat = await readChatItems(sources.items(), botId, (id) => id, sources.automations)
  const items = [...byChat.values()].flat().filter((item) => uids.has(item.uid))
  if (items.length === 0) {
    return []
  }
  // The item stands without its workers when that bot's chats can't be read.
  const chats = items.some((item) => item.dispatchRefs.length > 0)
    ? await (sources.peerChats?.(botId) ?? Promise.resolve({ chats: [] })).catch(
        (error: unknown) => {
          console.error('[bots] failed to read the workers of a task handed on:', error)
          return { chats: [] }
        }
      )
    : { chats: [] }
  const workers = chats.chats.flatMap((chat) => [...chat.running, ...chat.finished])
  const byKey = new Map(workers.map((worker) => [worker.key, worker]))
  return chatTasksOf({
    items,
    workers,
    lineage: readDispatchLineage(
      db,
      workers.flatMap((worker) => worker.dispatchId ?? [])
    ),
    asks: []
  }).map((task) => ({ task, workers: task.workerKeys.flatMap((key) => byKey.get(key) ?? []) }))
}

/** For each of `own` (this bot's open items) that was handed on, the open items other bots hold for it. */
export async function readChatTaskHandoffs(
  sources: BotChatActivitySources,
  db: OrchestrationDb,
  given: BotHandoffLinks['given'],
  own: ReadonlySet<string>
): Promise<Map<string, ChatTaskHandoff[]>> {
  const links = [...given].filter(([item]) => own.has(item))
  const uidsByBot = new Map<string, Set<string>>()
  for (const { to, uid } of links.flatMap(([, held]) => held)) {
    uidsByBot.set(to.botId, (uidsByBot.get(to.botId) ?? new Set()).add(uid))
  }
  const found = new Map(
    (await Promise.all([...uidsByBot].map(([botId, uids]) => peerTasks(sources, db, botId, uids))))
      .flat()
      .map((entry) => [entry.task.uid, entry])
  )
  return new Map(
    links.flatMap(([item, held]) => {
      const handoffs = held.flatMap(({ to, uid }): ChatTaskHandoff[] => {
        const entry = found.get(uid)
        return entry ? [{ bot: to, ...entry }] : []
      })
      return handoffs.length > 0 ? [[item, handoffs] as const] : []
    })
  )
}
