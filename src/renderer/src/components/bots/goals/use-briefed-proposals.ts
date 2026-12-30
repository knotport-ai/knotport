// The proposals a card from several bots names, each read from the bot that made it and again whenever
// that bot's goals change. It says which reads it can't vouch for, so nothing is answered on them.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { botHostGeneration, useBotHostGeneration } from '@/lib/bot-host-link-read'
import { useBotHostDown } from '@/lib/bot-host-views'
import { callBotRpc } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { BOT_GOAL_KINDS, botChangeBotIds } from '../../../../../shared/bots/bot-change-scope'
import type { GoalRollupRef } from '../../../../../shared/bots/bot-goal-rollup-cards'
import {
  proposalIdsByBot,
  unreadProposals,
  type BotProposalsRead
} from '../../../../../shared/bots/bot-goal-rollup-row'
import type { GoalProposalsRead, GoalProposalView } from '../../../../../shared/bots/bot-goal-views'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'

/** `on`: its computer's coming-back the read was asked in. */
type BotRead = BotProposalsRead<GoalProposalView, number>
type Reads = { asked: string; byBot: Readonly<Record<string, BotRead>> }

export type BriefedProposals = {
  /** By proposal id. One is missing until it is read, and once its host no longer keeps it. */
  proposals: ReadonlyMap<string, GoalProposalView>
  /** The ones that may stand another way than shown: not read yet, or not since their computer was
   *  last out of reach, or the last read of them failed or left them out. */
  unread: ReadonlySet<string>
  failed: boolean
  /** Their computer can't be reached now. */
  offline: boolean
  retry: () => void
}

export function useBriefedProposals(
  hostId: ExecutionHostId,
  refs: readonly GoalRollupRef[]
): BriefedProposals {
  const asked = proposalIdsByBot(refs)
  const offline = useBotHostDown(hostId) !== null
  const generation = useBotHostGeneration(hostId)
  const [reads, setReads] = useState<Reads>({ asked, byBot: {} })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    // Read again each time its computer is back: it may have changed meanwhile.
    if (offline) {
      return
    }
    const wanted = new Map<string, string[]>(JSON.parse(asked))
    const latest = new Map<string, number>()
    let live = true
    const load = (botId: string): void => {
      const ids = wanted.get(botId)
      if (!ids) {
        return
      }
      const read = (latest.get(botId) ?? 0) + 1
      latest.set(botId, read)
      const settle = (next: (before: BotRead | undefined) => BotRead): void => {
        if (live && latest.get(botId) === read) {
          setReads((before) => {
            const byBot = before.asked === asked ? before.byBot : {}
            return { asked, byBot: { ...byBot, [botId]: next(byBot[botId]) } }
          })
        }
      }
      const on = botHostGeneration(hostId)
      void callBotRpc<GoalProposalsRead>({ hostId }, 'bots.proposals.list', { botId, ids })
        .then(({ proposals, missing = [] }) =>
          settle(() => ({ proposals, missing, failed: false, on }))
        )
        .catch(() =>
          settle((before) => ({
            proposals: before?.proposals ?? [],
            missing: [],
            failed: true,
            on
          }))
        )
    }
    const stop = onBotsChanged(
      (_host, scope) =>
        (botChangeBotIds(scope, BOT_GOAL_KINDS) ?? [...wanted.keys()]).forEach(load),
      hostId,
      { kinds: BOT_GOAL_KINDS }
    )
    ;[...wanted.keys()].forEach(load)
    return () => {
      live = false
      stop()
    }
  }, [asked, attempt, generation, hostId, offline])
  const retry = useCallback(() => setAttempt((before) => before + 1), [])
  return useMemo(() => {
    const byBot = reads.asked === asked ? reads.byBot : {}
    return {
      proposals: new Map(
        Object.values(byBot).flatMap((read) => read.proposals.map((entry) => [entry.id, entry]))
      ),
      ...unreadProposals(asked, byBot, generation),
      offline,
      retry
    }
  }, [asked, generation, offline, reads, retry])
}
