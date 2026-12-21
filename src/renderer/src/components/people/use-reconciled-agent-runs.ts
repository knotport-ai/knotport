// Reconciles live active Bot runs with rendered transcript messages so the transition from
// `Working` to the final Bot reply is atomic: zero collapse-gap frame when `agent_run.completed`
// clears before history refetches, and zero duplicate-row flash when the reply lands first.
import { useEffect, useState } from 'react'
import type {
  BotId,
  ClientMessageId,
  EndedAgentRunView,
  MessageView,
  ServerMessageId
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'

export const AGENT_RUN_SETTLING_HOLD_MS = 30_000

export type ReconcilableAgentRun = {
  runId: string
  botId: BotId
  ownerAccountId: AccountId
  state: 'queued' | 'claimed' | 'working' | 'offline'
  startedAt: number | null
  stepLabel: string | null
  triggerMessageId?: ServerMessageId | null
  threadId?: string | null
}

export type ReconciledAgentRunsState<TRun extends ReconcilableAgentRun> = {
  conversationKey: string
  /** Message clientIds already present when a given runId was first observed. */
  baselines: ReadonlyMap<string, ReadonlySet<ClientMessageId>>
  /** Working runs visibly rendered on the previous render. */
  prevVisibleWorking: ReadonlyMap<string, TRun>
  /** Runs held after leaving `activeRuns` until their real Bot reply lands or the safety timer expires. */
  settling: ReadonlyMap<string, TRun>
}

const EMPTY_ENDED_RUNS: readonly EndedAgentRunView[] = []
const EMPTY_EXPIRED: ReadonlySet<string> = new Set()

export function createEmptyReconciledAgentRunsState<TRun extends ReconcilableAgentRun>(
  conversationKey = ''
): ReconciledAgentRunsState<TRun> {
  return {
    conversationKey,
    baselines: new Map(),
    prevVisibleWorking: new Map(),
    settling: new Map()
  }
}

function isRealBotReplyMessage(msg: MessageView, botId: BotId): boolean {
  if (msg.senderKind !== 'bot' || msg.senderBotId !== botId) {
    return false
  }
  if (
    msg.kind === 'event' ||
    msg.kind === 'bot_invite_request' ||
    msg.kind === 'delegation' ||
    (msg.kind !== 'bot_reply' &&
      (typeof msg.metadata?.event === 'string' || msg.body.startsWith('Invited bot '))) ||
    msg.body.trim().length === 0
  ) {
    return false
  }
  return true
}

export function hasMatchingBotReply(
  run: ReconcilableAgentRun,
  messages: readonly MessageView[],
  baselineIds?: ReadonlySet<ClientMessageId>,
  endedRun?: EndedAgentRunView
): boolean {
  const expectedReplyId = endedRun?.replyMessageId ?? null
  const expectedTriggerId = run.triggerMessageId ?? endedRun?.triggerMessageId ?? null
  const triggerSeq = expectedTriggerId
    ? (messages.find((m) => m.serverId === expectedTriggerId)?.serverSeq ?? null)
    : null
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]!
    if (!isRealBotReplyMessage(msg, run.botId)) {
      continue
    }
    if (expectedReplyId) {
      if (msg.serverId === expectedReplyId) {
        return true
      }
      if (msg.serverId !== null) {
        continue
      }
    }
    const answersId =
      typeof msg.metadata?.answers_message_id === 'string' ? msg.metadata.answers_message_id : null
    if (expectedTriggerId && answersId) {
      if (answersId === expectedTriggerId) {
        return true
      }
      continue
    }
    if (triggerSeq !== null && msg.serverSeq !== null && msg.serverSeq <= triggerSeq) {
      continue
    }
    if (baselineIds && baselineIds.size > 0 && !baselineIds.has(msg.clientId)) {
      const msgMs = Date.parse(msg.createdAt)
      if (run.startedAt === null || !Number.isFinite(msgMs) || msgMs >= run.startedAt - 60_000) {
        return true
      }
    }
  }
  return false
}

function isTerminalNoReplyOutcome(endedRun: EndedAgentRunView | undefined): boolean {
  return (
    endedRun !== undefined &&
    (endedRun.outcome === 'quiet' ||
      endedRun.outcome === 'canceled' ||
      endedRun.outcome === 'failed')
  )
}

export function reconcileAgentRunsState<TRun extends ReconcilableAgentRun>(
  prev: ReconciledAgentRunsState<TRun>,
  conversationKey: string,
  activeRuns: readonly TRun[],
  messages: readonly MessageView[],
  endedRuns: readonly EndedAgentRunView[] = EMPTY_ENDED_RUNS,
  expiredRunIds: ReadonlySet<string> = EMPTY_EXPIRED
): {
  visibleRuns: TRun[]
  settlingRunIds: string[]
  nextState: ReconciledAgentRunsState<TRun>
} {
  const base =
    prev.conversationKey === conversationKey
      ? prev
      : createEmptyReconciledAgentRunsState<TRun>(conversationKey)

  const currentMessageIds = new Set<ClientMessageId>()
  for (const msg of messages) {
    currentMessageIds.add(msg.clientId)
  }

  const endedByRunId = new Map<string, EndedAgentRunView>()
  for (const ended of endedRuns) {
    endedByRunId.set(ended.runId, ended)
  }

  const nextBaselines = new Map<string, ReadonlySet<ClientMessageId>>()
  const nextPrevVisibleWorking = new Map<string, TRun>()
  const nextSettling = new Map<string, TRun>()
  const activeRunIds = new Set<string>()
  const activeBotIds = new Set<BotId>()
  const visibleRuns: TRun[] = []

  for (const run of activeRuns) {
    activeRunIds.add(run.runId)
    activeBotIds.add(run.botId)
    const baseline = base.baselines.get(run.runId) ?? currentMessageIds
    nextBaselines.set(run.runId, baseline)
    const endedRun = endedByRunId.get(run.runId)
    if (hasMatchingBotReply(run, messages, baseline, endedRun)) {
      continue
    }
    visibleRuns.push(run)
    if (run.state !== 'offline') {
      nextPrevVisibleWorking.set(run.runId, run)
    }
  }

  // Carry forward existing settling runs that haven't matched a real Bot reply, been superseded, or expired.
  for (const [runId, run] of base.settling) {
    const endedRun = endedByRunId.get(runId)
    if (
      activeRunIds.has(runId) ||
      activeBotIds.has(run.botId) ||
      expiredRunIds.has(runId) ||
      isTerminalNoReplyOutcome(endedRun)
    ) {
      continue
    }
    const baseline = base.baselines.get(runId)
    if (hasMatchingBotReply(run, messages, baseline, endedRun)) {
      continue
    }
    if (baseline) {
      nextBaselines.set(runId, baseline)
    }
    nextSettling.set(runId, run)
    visibleRuns.push(run)
  }

  // Newly disappeared working runs enter settling until their real Bot reply lands or the safety timer fires.
  for (const [runId, run] of base.prevVisibleWorking) {
    const endedRun = endedByRunId.get(runId)
    if (
      activeRunIds.has(runId) ||
      nextSettling.has(runId) ||
      activeBotIds.has(run.botId) ||
      expiredRunIds.has(runId) ||
      isTerminalNoReplyOutcome(endedRun)
    ) {
      continue
    }
    const baseline = base.baselines.get(runId)
    if (hasMatchingBotReply(run, messages, baseline, endedRun)) {
      continue
    }
    if (baseline) {
      nextBaselines.set(runId, baseline)
    }
    nextSettling.set(runId, run)
    visibleRuns.push(run)
  }

  return {
    visibleRuns,
    settlingRunIds: [...nextSettling.keys()],
    nextState: {
      conversationKey,
      baselines: nextBaselines,
      prevVisibleWorking: nextPrevVisibleWorking,
      settling: nextSettling
    }
  }
}

type ReconciledSnapshot<TRun extends ReconcilableAgentRun> = {
  conversationKey: string
  activeRuns: readonly TRun[]
  messages: readonly MessageView[]
  endedRuns: readonly EndedAgentRunView[]
  expiredRunIds: ReadonlySet<string>
  state: ReconciledAgentRunsState<TRun>
  visibleRuns: TRun[]
  settlingRunIds: string[]
}

export function useReconciledAgentRuns<TRun extends ReconcilableAgentRun>(
  conversationKey: string,
  activeRuns: readonly TRun[],
  messages: readonly MessageView[],
  endedRuns: readonly EndedAgentRunView[] = EMPTY_ENDED_RUNS,
  holdMs = AGENT_RUN_SETTLING_HOLD_MS
): readonly TRun[] {
  const [expiredRunIds, setExpiredRunIds] = useState<ReadonlySet<string>>(() => EMPTY_EXPIRED)
  const [snapshot, setSnapshot] = useState<ReconciledSnapshot<TRun>>(() => {
    const initial = reconcileAgentRunsState(
      createEmptyReconciledAgentRunsState<TRun>(conversationKey),
      conversationKey,
      activeRuns,
      messages,
      endedRuns,
      EMPTY_EXPIRED
    )
    return {
      conversationKey,
      activeRuns,
      messages,
      endedRuns,
      expiredRunIds: EMPTY_EXPIRED,
      state: initial.nextState,
      visibleRuns: initial.visibleRuns,
      settlingRunIds: initial.settlingRunIds
    }
  })

  let current = snapshot
  if (
    snapshot.conversationKey !== conversationKey ||
    snapshot.activeRuns !== activeRuns ||
    snapshot.messages !== messages ||
    snapshot.endedRuns !== endedRuns ||
    snapshot.expiredRunIds !== expiredRunIds
  ) {
    const computed = reconcileAgentRunsState(
      snapshot.state,
      conversationKey,
      activeRuns,
      messages,
      endedRuns,
      expiredRunIds
    )
    current = {
      conversationKey,
      activeRuns,
      messages,
      endedRuns,
      expiredRunIds,
      state: computed.nextState,
      visibleRuns: computed.visibleRuns,
      settlingRunIds: computed.settlingRunIds
    }
    setSnapshot(current)
  }

  const settlingKey = current.settlingRunIds.join(',')
  useEffect(() => {
    if (!settlingKey) {
      return
    }
    const ids = settlingKey.split(',')
    const timers = ids.map((runId) =>
      window.setTimeout(() => {
        setExpiredRunIds((prev) => {
          if (prev.has(runId)) {
            return prev
          }
          const next = new Set(prev)
          next.add(runId)
          return next
        })
      }, holdMs)
    )
    return () => {
      for (const timer of timers) {
        window.clearTimeout(timer)
      }
    }
  }, [holdMs, settlingKey])

  return current.visibleRuns
}
