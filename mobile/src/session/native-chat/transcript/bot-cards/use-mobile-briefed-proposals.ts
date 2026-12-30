// The proposals a card from several bots names, each read from the bot that made it and again with every
// change on their computer; and the owner's answers to them. It says which reads it can't vouch for, so
// nothing is answered on them.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  GoalPlanAction,
  GoalRollupRef
} from '../../../../../../src/shared/bots/bot-goal-rollup-cards'
import {
  proposalIdsByBot,
  unreadProposals,
  type BotProposalsRead
} from '../../../../../../src/shared/bots/bot-goal-rollup-row'
import { besideConfirmations } from '../../../../bots/bot-failure-message'
import { hostConnectionEpoch } from '../../../../query/host-status-query'
import type { RpcClient } from '../../../../transport/rpc/rpc-client-contract'
import {
  proposalRespond,
  proposalSnooze,
  proposalsRead,
  type MobileProposal
} from './mobile-goal-card-operations'
import { subscribeGoalChanges } from './subscribe-goal-changes'
import { useMobileHostConnection } from './use-mobile-answering'

type BotRead = BotProposalsRead<MobileProposal, string>
type Reads = { asked: string; byBot: Readonly<Record<string, BotRead>> }

export type MobileBriefedProposals = {
  /** By proposal id. One is missing until it is read, and once its host no longer keeps it. */
  proposals: ReadonlyMap<string, MobileProposal>
  /** The ones that may stand another way than shown: not read yet, or not on this connection, or the
   *  last read of them failed or left them out. */
  unread: ReadonlySet<string>
  failed: boolean
  retry: () => void
  /** Answers one, and the others the owner saw beside it, then reads every bot's again; throws what the
   *  host said when it refused. */
  answer: (
    ref: Pick<GoalRollupRef, 'botId' | 'id'>,
    action: MobileProposalAnswer,
    covers: readonly string[]
  ) => Promise<void>
}

export type MobileProposalAnswer =
  | { action: Exclude<GoalPlanAction, 'snooze'> }
  | { action: 'snooze'; until: number }

export function useMobileBriefedProposals(
  client: RpcClient | null,
  rollupId: string,
  refs: readonly GoalRollupRef[]
): MobileBriefedProposals {
  const asked = proposalIdsByBot(refs)
  const connection = useMobileHostConnection(client)
  const [reads, setReads] = useState<Reads>({ asked, byBot: {} })
  const latest = useRef(new Map<string, number>())
  const load = useCallback(
    async (named: readonly string[] | null): Promise<void> => {
      if (!client) {
        return
      }
      const wanted: [string, string[]][] = JSON.parse(asked)
      const loadOne = async (botId: string, ids: string[]): Promise<void> => {
        const read = (latest.current.get(botId) ?? 0) + 1
        latest.current.set(botId, read)
        const settle = (next: (before: BotRead | undefined) => BotRead): void => {
          // A later read of the same bot says how it stands now.
          if (latest.current.get(botId) === read) {
            setReads((before) => {
              const byBot = before.asked === asked ? before.byBot : {}
              return { asked, byBot: { ...byBot, [botId]: next(byBot[botId]) } }
            })
          }
        }
        const on = hostConnectionEpoch(client)
        try {
          const { proposals, missing } = proposalsRead.interpret(
            await proposalsRead.request(client, { botId, ids })
          )
          settle(() => ({ proposals, missing, failed: false, on }))
        } catch {
          settle((before) => ({
            proposals: before?.proposals ?? [],
            missing: [],
            failed: true,
            on
          }))
        }
      }
      await Promise.all(
        wanted
          .filter(([botId]) => named === null || named.includes(botId))
          .map(([botId, ids]) => loadOne(botId, ids))
      )
    },
    [asked, client]
  )
  useEffect(
    () => (client ? subscribeGoalChanges(client, (botIds) => void load(botIds)) : undefined),
    [client, load]
  )
  const answer = useCallback<MobileBriefedProposals['answer']>(
    async ({ botId, id: proposalId }, given, covers) => {
      if (!client) {
        throw new Error('There is no host to answer')
      }
      // The briefing goes with it: once another has the proposal, or its own bot, this answers nothing.
      const asks = {
        botId,
        proposalId,
        rollupId,
        ...(covers.length > 0 ? { covers: [...covers] } : {})
      }
      if (given.action === 'snooze') {
        const { until } = given
        proposalSnooze.interpret(await proposalSnooze.request(client, { ...asks, until }))
      } else {
        const response = given.action
        await besideConfirmations.sayYes([proposalId], async (confirm) =>
          proposalRespond.interpret(
            await proposalRespond.request(client, { ...asks, response, ...confirm })
          )
        )
      }
      // One answer settles the same thing from other bots, so every bot's is read again.
      await load(null)
    },
    [client, load, rollupId]
  )
  return useMemo(() => {
    const byBot = reads.asked === asked ? reads.byBot : {}
    return {
      proposals: new Map(
        Object.values(byBot).flatMap((read) => read.proposals.map((entry) => [entry.id, entry]))
      ),
      ...unreadProposals(asked, byBot, connection),
      retry: () => void load(null),
      answer
    }
  }, [answer, asked, connection, load, reads])
}
