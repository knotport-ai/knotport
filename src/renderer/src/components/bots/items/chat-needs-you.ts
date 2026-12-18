// What a bot chat waits on its owner for, as its one Needs you pill counts and lists it: the chat's own
// items that need the owner, and the questions the owner's other bots ask through the chat. An item
// counts once however it reaches the chat (a handoff and a link to the same task).
import { botRefKey, type BotRef } from '@/lib/bot-hosts'
import type { ChatTask } from '../../../../../shared/bots/bot-chat-tasks'
import {
  projectSharedQuestion,
  type DecisionWrite
} from '../../../../../shared/bots/bot-decision-state'
import {
  BOT_ITEM_OWNER_ACTION_GROUPS,
  type BotItemOwnerActionKind
} from '../../../../../shared/bots/bot-item-owner-action'
import type { SharedTaskView } from '../../../../../shared/bots/shared-task-approval'

export type ChatNeedsYouEntry = {
  /** The item: its bot and its uid. */
  key: string
  /** The ask it waits on: a new ask on the same item forgets an open that failed. */
  ask: string
  number: number
  title: string
  intent: BotItemOwnerActionKind | null
  /** A result handed over for the owner's acceptance. */
  delivery: boolean
  /** Another bot's item asked through this chat: that bot's name. */
  from: string | null
  /** The chat's own items open in its bot's Items panel; another bot's ask opens where it was asked. */
  open: { kind: 'item'; bot: BotRef; uid: string } | { kind: 'shared'; view: SharedTaskView }
}

function itemKey(bot: BotRef, uid: string): string {
  return JSON.stringify([bot.hostId, bot.id, uid])
}

/** The other bots' asks this chat holds that still wait on an unanswered line. */
export function chatSharedAsks(
  views: readonly SharedTaskView[],
  sessionId: string,
  writes: ReadonlyMap<string, readonly DecisionWrite[]>
): ChatNeedsYouEntry[] {
  return views.flatMap((view): ChatNeedsYouEntry[] => {
    if (view.mirror.chatId !== sessionId && view.mirror.sessionId !== sessionId) {
      return []
    }
    const bot: BotRef = { hostId: 'local', id: view.origin.botId }
    const ask = projectSharedQuestion(view, writes.get(botRefKey(bot)) ?? [])
    if (!ask?.waiting || ask.lines.every((line) => line.answered)) {
      return []
    }
    return [
      {
        key: itemKey(bot, view.origin.uid),
        ask: `${view.id}:${ask.event}`,
        number: view.origin.number,
        title: view.origin.title ?? '',
        intent: ask.intent ?? null,
        delivery: ask.delivery === true,
        from: view.origin.name || null,
        open: { kind: 'shared', view }
      }
    ]
  })
}

/** The chat's own Needs you items, then the other bots' asks, each item once, in Needs you's group
 *  order (what to decide, what to check, the rest). */
export function chatNeedsYouEntries(
  bot: BotRef | null,
  tasks: readonly ChatTask[],
  shared: readonly ChatNeedsYouEntry[]
): ChatNeedsYouEntry[] {
  const own = bot
    ? tasks.flatMap((task): ChatNeedsYouEntry[] =>
        task.state.kind === 'needs-you'
          ? [
              {
                key: itemKey(bot, task.uid),
                ask: `${task.uid}:${task.state.askId ?? ''}`,
                number: task.number,
                title: task.title,
                intent: task.state.intent ?? null,
                delivery: task.state.delivery === true,
                from: null,
                open: { kind: 'item', bot, uid: task.uid }
              }
            ]
          : []
      )
    : []
  const seen = new Set<string>()
  const unique = [...own, ...shared].filter((entry) => {
    if (seen.has(entry.key)) {
      return false
    }
    seen.add(entry.key)
    return true
  })
  return BOT_ITEM_OWNER_ACTION_GROUPS.flatMap((group) =>
    unique.filter((entry) => (entry.intent ?? 'other') === group)
  )
}
