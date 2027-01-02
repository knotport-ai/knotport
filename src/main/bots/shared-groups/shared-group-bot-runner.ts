import { BotReplyPublishError } from './shared-group-bot-reply-publication'
import { getActivePeopleOwnerTurn } from './people-owner-turn-context'
// Desktop host runner for Phase 5b: claims `agent_run.queued` leases (for both unified groups
// and 1:1 People DMs), streams throttled sanitized `step_label` heartbeats, routes turns into
// `group_bot_session_binding` with frozen non-owner confinement, projects real Bot Items
// (`In progress` -> `Needs you` / `Waiting` -> `Done`), posts deterministic `bot_reply` messages,
// and handles cancellation.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import type { BotId, ConversationId } from '../../../shared/conversations/chat-view'
import type { ParsedChatSyncEvent } from '../../../shared/conversations/chat-sync-event-wire'
import { ChatRequestError } from '../../people/chat/chat-sync-client'
import { LEASE_HEARTBEAT_MS, STEP_HEARTBEAT_MIN_INTERVAL_MS } from './shared-group-bot-heartbeat'
import { SharedGroupBotItemProjector } from './shared-group-bot-item-projector'
import { runClaimedBotTurn, type ActiveClaimedRunHandle } from './shared-group-bot-claimed-run'
import { createSharedBotTurnCallbacks } from './shared-group-bot-turn-callbacks'
import { TriggerBurstHolds } from './trigger-burst-hold'
import { settleCoveredClaimedRun } from './trigger-burst-run'
import type { RunEndedElsewhere, SharedGroupBotRunnerDeps } from './shared-group-bot-runner-types'
import type { LeftRun } from './left-shared-runs'
import { isDiscussionRun } from '../discussions/discussion-claimed-run'
import { settleFailedDiscussionRun } from '../discussions/discussion-settlement'
import { formatSanitizedBotFailureReply } from './non-owner-confinement-enforcement'
import { declineRunDelegation } from './shared-group-bot-delegation-lifecycle'
import { settleClaimedRunFailure } from './shared-group-bot-run-failure'
import { SharedTurnFailureError } from './shared-turn-failure'
import {
  agentRunCancelReason,
  agentRunFailureReason
} from '../../../shared/conversations/agent-run-failure-reason'
export { formatSanitizedBotFailureReply }
export { LEASE_HEARTBEAT_MS, STEP_HEARTBEAT_MIN_INTERVAL_MS }
export type * from './shared-group-bot-runner-types'

const SKIP_CLAIM_ERROR_CODES = new Set([
  'RUN_ALREADY_CLAIMED',
  'RUN_CANCELED',
  'RUN_ALREADY_SETTLED',
  'RUN_LEASE_EXHAUSTED',
  'BOT_NOT_IN_GROUP',
  'CONVERSATION_CLOSED'
])

function isSkippableClaimError(error: unknown): boolean {
  return (
    error instanceof ChatRequestError &&
    error.statusCode === 409 &&
    error.errorCode !== undefined &&
    SKIP_CLAIM_ERROR_CODES.has(error.errorCode)
  )
}

export class SharedGroupBotRunner {
  private readonly activeRuns = new Map<string, ActiveClaimedRunHandle>()
  private readonly projector: SharedGroupBotItemProjector | null
  private readonly triggerBursts: TriggerBurstHolds | null
  private disposed = false

  constructor(private readonly deps: SharedGroupBotRunnerDeps) {
    this.triggerBursts = deps.triggerBursts
      ? new TriggerBurstHolds(deps.triggerBursts, deps.now)
      : null
    this.projector = deps.botItems ? new SharedGroupBotItemProjector(deps.botItems) : null
  }

  handleSyncEvent(event: ParsedChatSyncEvent): Promise<void> {
    if (this.disposed) {
      return Promise.resolve()
    }
    if (event.kind === 'agent_run.queued') {
      const active = this.activeRuns.get(event.run.run_id)
      if (active) {
        active.requeued = true
      }
      return this.tryClaimAndRun(event.run.run_id, event.run.bot_id, true)
    }
    // Sent when a message reaches a bot whose host lease has lapsed, or once a lapsed run lease leaves
    // a run waiting. This computer may be the host it waits for.
    if (event.kind === 'agent_run.offline') {
      return this.renewHostAndRun(event.offline.run_id, event.offline.bot_id)
    }
    if (event.kind === 'agent_run.canceled') {
      return this.activeRuns.has(event.canceled.run_id)
        ? this.cancelActiveRun(event.canceled.run_id, { cancelCode: event.canceled.cancel_code })
        : this.cancelLeftRunItem(event.canceled)
    }
    return Promise.resolve()
  }

  async catchUpPendingRuns(): Promise<void> {
    const deviceId = this.deps.getDeviceId()
    if (this.disposed || !deviceId) {
      return
    }
    try {
      const res = await this.deps.withAuth((auth) =>
        this.deps.api.listPendingAgentRuns(auth, { deviceId })
      )
      if (this.disposed || res.status === 'off') {
        return
      }
      for (const run of res.value) {
        if (this.findLocalBot(run.bot_id) && !this.activeRuns.has(run.run_id)) {
          void this.tryClaimAndRun(run.run_id, run.bot_id, false)
        }
      }
    } catch (error) {
      this.deps.onError?.(error)
    }
  }

  async cancelActiveRun(runId: string, end: RunEndedElsewhere = {}): Promise<void> {
    const active = this.activeRuns.get(runId)
    if (!active || active.canceled) {
      return
    }
    active.canceled = true
    active.leaseLost = end.leaseLost
    this.deps.onRunEndedElsewhere?.(runId, end)
    active.heartbeat?.stop()
    const lead = getActivePeopleOwnerTurn(active.sessionId)
    active.controller.abort()
    // A queued correction can be withdrawn without stopping the earlier run.
    if (active.sessionId && (!lead || lead.runId === runId)) {
      await this.deps.stopSession?.(active.sessionId).catch(() => undefined)
    }
    active.release?.(new Error('Bot turn aborted'))
    if (active.discussion) {
      return
    }
    if (this.projector && active.itemUid && active.sessionId && active.policy) {
      await this.projector
        .cancelItem({
          itemUid: active.itemUid,
          botId: active.botId,
          sessionId: active.sessionId,
          reason: end.leaseLost
            ? 'This computer lost the run'
            : end.failureCode
              ? agentRunFailureReason(end.failureCode)
              : agentRunCancelReason(end.cancelCode),
          policy: active.policy
        })
        .catch(() => undefined)
    }
    // Another computer may still finish a run whose lease alone was lost, and the server has already
    // failed the delegation of a run it ended.
    if (end.leaseLost || end.failureCode) {
      return
    }
    if (active.delegationId && !active.delegationSettled) {
      active.delegationSettled = true
      await declineRunDelegation(this.deps, active.delegationId, 'Canceled')
    }
  }

  isInHand(runId: string): boolean {
    return this.activeRuns.has(runId)
  }

  /** Ends what a run that is over left on this computer: its hidden session and its open item. */
  async endLeftRun(run: LeftRun & { sessionId: string | null }): Promise<void> {
    const { sessionId } = run
    // Runs of one bot in one chat can share a session; one still in hand keeps it.
    const shared = [...this.activeRuns.values()].some(
      (active) => active.sessionId && sessionId?.startsWith(active.sessionId)
    )
    if (sessionId && !shared) {
      await this.deps.stopSession?.(sessionId).catch(() => undefined)
    }
    await this.cancelLeftRunItem(run, 'The run ended while this computer was away')
  }

  private async cancelLeftRunItem(run: LeftRun, note?: string): Promise<void> {
    if (!this.projector || !this.findLocalBot(run.bot_id)) {
      return
    }
    const sessionId = await this.deps.getSessionBinding(run.conversation_id, run.bot_id)
    if (sessionId) {
      await this.projector
        .cancelLeftRunItem({
          runId: run.run_id,
          botId: run.bot_id,
          sessionId,
          scope: { accountId: run.owner_account_id, conversationId: run.conversation_id },
          ...(note ? { note } : {})
        })
        .catch(() => undefined)
    }
  }

  dispose(): void {
    this.disposed = true
    this.triggerBursts?.dispose()
    for (const active of this.activeRuns.values()) {
      active.canceled = true
      active.heartbeat?.stop()
      active.controller.abort()
      active.release?.(new Error('Bot turn aborted'))
    }
    this.activeRuns.clear()
  }

  private findLocalBot(botId: BotId): Bot | undefined {
    return this.deps
      .listBots()
      .find((bot) => bot.id === botId && (!bot.hostId || bot.hostId === 'local'))
  }

  private async ensureMemberSessionId(
    conversationId: ConversationId,
    botId: BotId
  ): Promise<string> {
    const existing = await this.deps.getSessionBinding(conversationId, botId)
    if (existing) {
      return existing
    }
    const created = `bot-group-member-${randomUUID()}`
    await this.deps.setSessionBinding(conversationId, botId, created)
    return created
  }

  private async renewHostAndRun(runId: string, botId: BotId): Promise<void> {
    if (this.disposed || this.activeRuns.has(runId) || !this.findLocalBot(botId)) {
      return
    }
    // The server refuses a claim from a host without a lease. A failed renewal still tries, since
    // the lease may be held already.
    await this.deps.renewBotHost?.(botId).catch(() => false)
    await this.tryClaimAndRun(runId, botId, false)
  }

  private async tryClaimAndRun(runId: string, botId: BotId, live: boolean): Promise<void> {
    const bot = this.findLocalBot(botId)
    const deviceId = this.deps.getDeviceId()
    if (this.disposed || this.activeRuns.has(runId) || !bot || !deviceId) {
      return
    }
    const active: ActiveClaimedRunHandle = {
      runId,
      botId,
      delegationId: null,
      delegationSettled: false,
      sessionId: null,
      itemUid: null,
      policy: null,
      conversation: null,
      controller: new AbortController(),
      canceled: false,
      heartbeat: null,
      triggerThread: null
    }
    this.activeRuns.set(runId, active)
    let claimed: ClaimedAgentRunSnapshot | null = null
    try {
      const claimRes = await this.deps.withAuth((auth) =>
        this.deps.api.claimAgentRun(auth, { runId, deviceId })
      )
      if (this.disposed || active.canceled || claimRes.status === 'off') {
        return
      }
      claimed = claimRes.value
      active.delegationId = claimed.delegation_id ?? null
      active.discussion = isDiscussionRun(claimed)
      const request = (await this.triggerBursts?.wait(claimed, {
        live,
        signal: active.controller.signal
      })) ?? { kind: 'run' }
      if (request.kind === 'aborted' || this.disposed || active.canceled) {
        return
      }
      if (request.kind === 'covered') {
        await settleCoveredClaimedRun(this.deps, claimed)
        return
      }
      const released = new Promise<never>((_resolve, reject) => (active.release = reject))
      released.catch(() => undefined)
      const turn = runClaimedBotTurn({
        active,
        bot,
        claimed,
        throughSequence: request.throughSequence,
        deps: this.deps,
        projector: this.projector,
        isActive: () => !this.disposed && !active.canceled && !active.givenUp,
        ensureMemberSessionId: (convId, id) => this.ensureMemberSessionId(convId, id),
        onCancel: (id, end) => this.cancelActiveRun(id, end),
        onStalled: () => {
          active.givenUp = true
          active.controller.abort()
          active.release?.(new SharedTurnFailureError('turn_stalled'))
        },
        makeTurnCallbacks: (id, sessionId, itemState, hb) =>
          createSharedBotTurnCallbacks(this.projector, id, sessionId, itemState, hb)
      })
      // A turn that ignores its abort is left behind, and must not reject unheard later.
      turn.catch(() => undefined)
      await Promise.race([turn, released])
    } catch (error) {
      if (isSkippableClaimError(error)) {
        return
      }
      const replyPublishFailed = error instanceof BotReplyPublishError
      await (claimed && active.discussion
        ? settleFailedDiscussionRun({ deps: this.deps, active, claimed, error, replyPublishFailed })
        : settleClaimedRunFailure({
            deps: this.deps,
            projector: this.projector,
            active,
            claimed,
            botId,
            error,
            replyPublishFailed
          }))
      this.deps.onError?.(error)
    } finally {
      active.heartbeat?.stop()
      active.profileGuard?.release()
      this.activeRuns.delete(runId)
    }
    // A discussion's reports and turns about the same message share one run ID, so the next one can
    // be queued before this one is out of hand.
    // Nobody is told of a run whose lease lapsed, so this computer asks for it again itself.
    if (active.discussion ? active.requeued : active.leaseLost) {
      await this.tryClaimAndRun(runId, botId, false)
    }
  }
}
