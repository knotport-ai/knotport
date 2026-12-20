import { getActivePeopleOwnerTurn } from './people-owner-turn-context'
// Desktop host runner for Phase 5b: claims `agent_run.queued` leases (for both unified groups
// and 1:1 People DMs), streams throttled sanitized `step_label` heartbeats, routes turns into
// `group_bot_session_binding` with frozen non-owner confinement, projects real Bot Items
// (`In progress` -> `Needs you` / `Waiting` -> `Done`), posts deterministic `bot_reply` messages,
// and handles `cancel` and offline own-Bot turns.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import type {
  BotId,
  ConversationId,
  ServerMessageId
} from '../../../shared/conversations/chat-view'
import type { ParsedChatSyncEvent } from '../../../shared/conversations/chat-sync-event-wire'
import { ChatRequestError } from '../../people/chat/chat-sync-client'
import { LEASE_HEARTBEAT_MS, STEP_HEARTBEAT_MIN_INTERVAL_MS } from './shared-group-bot-heartbeat'
import { SharedGroupBotItemProjector } from './shared-group-bot-item-projector'
import { runClaimedBotTurn, type ActiveClaimedRunHandle } from './shared-group-bot-claimed-run'
import { executeOfflineOwnBotTurn } from './shared-group-bot-offline'
import {
  claimAndSettleDuplicateCloudRunQuietly,
  createSharedBotTurnCallbacks,
  isDeduplicatedLocalOwnerMention,
  LocalOwnerTurnTracker,
  settleDuplicateCloudLeaseQuietly,
  type LocalOwnerTurnResult
} from './shared-group-bot-local-dedup'
import { formatSanitizedBotFailureReply } from './non-owner-confinement-enforcement'
import {
  declineRunDelegation,
  settleClaimedRunFailure
} from './shared-group-bot-delegation-lifecycle'
export { formatSanitizedBotFailureReply }
import type {
  OfflineOwnBotTurnInput,
  SharedGroupBotRunnerDeps
} from './shared-group-bot-runner-types'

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
  private readonly localOwnerTurns = new LocalOwnerTurnTracker()
  private readonly projector: SharedGroupBotItemProjector | null
  private disposed = false

  constructor(private readonly deps: SharedGroupBotRunnerDeps) {
    this.projector = deps.botItems ? new SharedGroupBotItemProjector(deps.botItems) : null
  }

  handleSyncEvent(event: ParsedChatSyncEvent): Promise<void> {
    if (this.disposed) {
      return Promise.resolve()
    }
    if (event.kind === 'agent_run.queued') {
      return this.tryClaimAndRun(event.run.run_id, event.run.bot_id, {
        conversationId: event.run.conversation_id,
        triggerMessageId: event.run.trigger_message_id,
        isOwnerMention:
          event.run.requester_account_id === event.run.owner_account_id &&
          event.run.trigger_kind === 'mention'
      })
    }
    if (event.kind === 'agent_run.canceled') {
      return this.cancelActiveRun(event.canceled.run_id)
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
          void this.tryClaimAndRun(run.run_id, run.bot_id, {
            conversationId: run.conversation_id,
            triggerMessageId: run.trigger_message_id,
            isOwnerMention:
              run.requester_account_id === run.owner_account_id && run.trigger_kind === 'mention'
          })
        }
      }
    } catch (error) {
      this.deps.onError?.(error)
    }
  }

  runLocalOwnBotTurn(input: OfflineOwnBotTurnInput): Promise<LocalOwnerTurnResult> {
    if (this.disposed) {
      return Promise.reject(new Error('Bot runner has been disposed'))
    }
    const existing = this.localOwnerTurns.get(
      input.conversationId,
      input.triggerClientMessageId,
      input.botId
    )
    if (existing) {
      return existing
    }
    const bot = this.findLocalBot(input.botId)
    if (!bot || bot.paused) {
      return Promise.reject(new Error(`Local bot not found: ${input.botId}`))
    }
    const promise = executeOfflineOwnBotTurn({
      input,
      bot,
      deps: this.deps,
      projector: this.projector,
      ensureMemberSessionId: (convId, botId) => this.ensureMemberSessionId(convId, botId),
      makeTurnCallbacks: (botId, sessionId, itemState) =>
        createSharedBotTurnCallbacks(this.projector, botId, sessionId, itemState, null)
    })
    this.localOwnerTurns.record(
      input.conversationId,
      input.triggerClientMessageId,
      input.botId,
      promise
    )
    return promise
  }

  runOfflineOwnBotTurn(input: OfflineOwnBotTurnInput): Promise<LocalOwnerTurnResult> {
    return this.runLocalOwnBotTurn(input)
  }

  async cancelActiveRun(runId: string): Promise<void> {
    const active = this.activeRuns.get(runId)
    if (!active || active.canceled) {
      return
    }
    active.canceled = true
    active.heartbeat?.stop()
    const lead = getActivePeopleOwnerTurn(active.sessionId)
    active.controller.abort()
    // A queued correction can be withdrawn without stopping the earlier run.
    if (active.sessionId && (!lead || lead.runId === runId)) {
      await this.deps.stopSession?.(active.sessionId).catch(() => undefined)
    }
    if (this.projector && active.itemUid && active.sessionId && active.policy) {
      await this.projector
        .cancelItem({
          itemUid: active.itemUid,
          botId: active.botId,
          sessionId: active.sessionId,
          reason: 'Canceled',
          policy: active.policy
        })
        .catch(() => undefined)
    }
    if (active.delegationId && !active.delegationSettled) {
      active.delegationSettled = true
      await declineRunDelegation(this.deps, active.delegationId, 'Canceled')
    }
  }

  dispose(): void {
    this.disposed = true
    for (const active of this.activeRuns.values()) {
      active.canceled = true
      active.heartbeat?.stop()
      active.controller.abort()
    }
    this.activeRuns.clear()
    this.localOwnerTurns.clear()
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

  private async tryClaimAndRun(
    runId: string,
    botId: BotId,
    hint?: {
      conversationId: ConversationId
      triggerMessageId: ServerMessageId
      isOwnerMention: boolean
    }
  ): Promise<void> {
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
      if (
        hint?.isOwnerMention &&
        (await isDeduplicatedLocalOwnerMention(
          this.localOwnerTurns,
          this.deps,
          hint.conversationId,
          hint.triggerMessageId,
          botId
        ))
      ) {
        await claimAndSettleDuplicateCloudRunQuietly(this.deps, runId, deviceId)
        return
      }
      const claimRes = await this.deps.withAuth((auth) =>
        this.deps.api.claimAgentRun(auth, { runId, deviceId })
      )
      if (this.disposed || active.canceled || claimRes.status === 'off') {
        return
      }
      claimed = claimRes.value
      if (
        claimed.frozen_identity.is_owner_request &&
        claimed.trigger_kind === 'mention' &&
        (await isDeduplicatedLocalOwnerMention(
          this.localOwnerTurns,
          this.deps,
          claimed.conversation_id,
          claimed.trigger_message_id,
          claimed.bot_id
        ))
      ) {
        await settleDuplicateCloudLeaseQuietly(this.deps, claimed.run_id, claimed.lease_token)
        return
      }
      active.delegationId = claimed.delegation_id ?? null
      await runClaimedBotTurn({
        active,
        bot,
        claimed,
        deps: this.deps,
        projector: this.projector,
        isActive: () => !this.disposed && !active.canceled,
        ensureMemberSessionId: (convId, id) => this.ensureMemberSessionId(convId, id),
        onCancel: (id) => this.cancelActiveRun(id),
        makeTurnCallbacks: (id, sessionId, itemState, hb) =>
          createSharedBotTurnCallbacks(this.projector, id, sessionId, itemState, hb)
      })
    } catch (error) {
      if (isSkippableClaimError(error)) {
        return
      }
      await settleClaimedRunFailure({
        deps: this.deps,
        projector: this.projector,
        active,
        claimed,
        botId,
        error
      })
      this.deps.onError?.(error)
    } finally {
      active.heartbeat?.stop()
      this.activeRuns.delete(runId)
    }
  }
}
