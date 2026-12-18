import { translate } from '@/i18n/i18n'
import { useSyncExternalStore } from 'react'
import { botRefKey, type BotRef } from '@/lib/bot-hosts'
import { botItemCountRevision, readBotItemsNeedingOwner } from '@/lib/bot-catalog-snapshot'
import {
  remainingDecisionLines,
  type DecisionWrite
} from '../../../../../shared/bots/bot-decision-state'

type Send = DecisionWrite & {
  baseline: number | null
  revision: number | undefined
  settled: boolean
}
const none: readonly Send[] = []
let byBot: ReadonlyMap<string, readonly Send[]> = new Map()
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useDecisionWrites(bot: BotRef | null) {
  const key = bot && botRefKey(bot)
  const snapshot = () => (key ? (byBot.get(key) ?? none) : none)
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

export function useLocalDecisionWrites() {
  return useSyncExternalStore(subscribe, () => byBot)
}

function publish(key: string, writes: readonly Send[]) {
  const next = new Map(byBot)
  if (writes.length) {
    next.set(key, writes)
  } else {
    next.delete(key)
  }
  byBot = next
  for (const listener of listeners) {
    listener()
  }
}

/** One reservation per question line across the original card and all its mirrors. */
export async function sendDecision<T>(
  bot: BotRef,
  write: DecisionWrite,
  post: () => Promise<T>
): Promise<T> {
  const key = botRefKey(bot)
  const current = () => byBot.get(key) ?? none
  if (
    remainingDecisionLines(current(), write.uid, write.askId, write.lines).length !==
    write.lines.length
  ) {
    throw new Error(translate('sharedTask.answered', 'Answered'))
  }
  const send = {
    ...write,
    baseline: readBotItemsNeedingOwner(bot),
    revision: botItemCountRevision(bot.hostId),
    settled: false
  }
  publish(key, [...current(), send])
  const remove = () =>
    publish(
      key,
      current().filter((entry) => entry !== send)
    )
  try {
    const result = await post()
    // Keep confirmed lines until each independently refreshed read no longer
    // names them. Do not expire back to an open card if the host goes offline.
    // Bound history for surfaces that closed before their next read.
    if (current().includes(send)) {
      const recent = current()
        .filter((w) => w.settled && w.uid !== send.uid)
        .slice(-64)
      const active = current().filter(
        (w) => !w.settled || (w.uid === send.uid && w.askId === send.askId)
      )
      // A competing surface may have won the race. Never attribute our own
      // attempted words to somebody else's confirmed reply.
      const duplicate =
        typeof result === 'object' &&
        result !== null &&
        'status' in result &&
        result.status === 'already_answered'
      const confirmed = { ...send, settled: true, words: duplicate ? '' : send.words }
      publish(key, [...recent, ...active.map((w) => (w === send ? confirmed : w))])
    }
    return result
  } catch (error) {
    remove()
    throw error
  }
}

/** Cap the old aggregate, never subtract twice if a newer host count has already arrived. */
export function optimisticNeedsYou(
  count: number,
  writes: readonly Send[],
  revision?: number
): number {
  const completed = new Set<string>()
  let baseline = 0
  for (const write of writes) {
    if (
      write.baseline === null ||
      write.revision !== revision ||
      remainingDecisionLines(writes, write.uid, write.askId, write.open).length
    ) {
      continue
    }
    completed.add(write.uid)
    baseline = Math.max(baseline, write.baseline)
  }
  return completed.size ? Math.min(count, Math.max(0, baseline - completed.size)) : count
}

export function resetDecisionWrites(): void {
  byBot = new Map()
  for (const listener of listeners) {
    listener()
  }
}
