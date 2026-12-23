// Which live Bot runs get a row of their own in a conversation's panel and sidebar. A run that works on
// a delegation or discussion is shown by that row, and one Bot never has two rows of its own.
import {
  applyEffectiveAgentRunStates,
  isAgentRunActivelyWorking,
  type AgentRunBotMemberLike
} from '../../../../shared/conversations/agent-run-state'
import type { ActiveAgentRunView } from '../../../../shared/conversations/chat-view'
import { isOpenDelegationState } from '../../../../shared/conversations/delegation-state'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'

/** `botWorking`: one of its bots has a live run on it, which the delegation itself may not say yet. */
export type LiveDelegationView = DelegationView & { botWorking?: true }

function botWorksOn(delegation: DelegationView, botId: string): boolean {
  const { discussion, state, fromBotId, toBotId } = delegation
  if (!isOpenDelegationState(state)) {
    return false
  }
  if (discussion) {
    return discussion.phase === 'active' && (fromBotId === botId || toBotId === botId)
  }
  // Whoever asked back waits for the answer, so a run of that bot is about something else.
  return state !== 'asked_back' && toBotId === botId
}

/** The delegation whose row stands for this run. A run that names none known here goes by its bot. */
export function delegationOfRun(
  run: Pick<ActiveAgentRunView, 'botId' | 'conversationId' | 'delegationId'>,
  delegations: readonly DelegationView[]
): DelegationView | null {
  const here = delegations.filter((entry) => entry.conversationId === run.conversationId)
  const named = here.find((entry) => entry.id === run.delegationId)
  if (named) {
    return named
  }
  const open = here.filter((entry) => botWorksOn(entry, run.botId))
  return (
    open.find((entry) => entry.discussion?.nextSpeakerBotId === run.botId) ?? open.at(0) ?? null
  )
}

function supersedes(next: ActiveAgentRunView, shown: ActiveAgentRunView): boolean {
  const nextWaits = next.state === 'queued'
  const shownWaits = shown.state === 'queued'
  return nextWaits === shownWaits ? (next.startedAt ?? 0) >= (shown.startedAt ?? 0) : shownWaits
}

/** Runs that need a row of their own, one per bot: its working run before a queued one, then the latest. */
export function selectVisibleAgentRuns(args: {
  runs: readonly ActiveAgentRunView[]
  delegations: readonly DelegationView[]
  botMembers?: readonly AgentRunBotMemberLike[]
}): ActiveAgentRunView[] {
  const byBot = new Map<string, ActiveAgentRunView>()
  for (const run of applyEffectiveAgentRunStates(args.runs, args.botMembers)) {
    if (run.state === 'offline' || delegationOfRun(run, args.delegations)) {
      continue
    }
    const shown = byBot.get(run.botId)
    if (!shown || supersedes(run, shown)) {
      byBot.set(run.botId, run)
    }
  }
  return [...byBot.values()]
}

/** Ids of the delegations a bot is working on right now. */
export function liveDelegationIds(
  runs: readonly ActiveAgentRunView[],
  delegations: readonly DelegationView[],
  botMembers?: readonly AgentRunBotMemberLike[]
): string[] {
  const ids = runs
    .filter((run) => isAgentRunActivelyWorking(run, botMembers))
    .flatMap((run) => delegationOfRun(run, delegations)?.id ?? [])
  return [...new Set(ids)].sort()
}

export function markLiveDelegations(
  delegations: readonly DelegationView[],
  liveIds: readonly string[]
): readonly LiveDelegationView[] {
  return liveIds.length === 0
    ? delegations
    : delegations.map((entry) =>
        liveIds.includes(entry.id) ? { ...entry, botWorking: true as const } : entry
      )
}
