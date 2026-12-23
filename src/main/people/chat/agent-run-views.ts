// How a run's snapshots and list entries, as the server words them, read as the runs a chat shows.
import {
  BOT_REPLY_PUBLISH_FAILED,
  type ActiveAgentRunListEntry
} from '../../../shared/conversations/agent-run-wire'
import type {
  ActiveAgentRunView,
  EndedAgentRunView,
  ServerMessageId
} from '../../../shared/conversations/chat-view'
import type {
  AgentRunSnapshot,
  ClaimedAgentRunSnapshot
} from '../../../shared/conversations/chat-wire'

export function parseIsoMs(iso: string | null | undefined): number | null {
  const ms = iso ? Date.parse(iso) : Number.NaN
  return Number.isFinite(ms) ? ms : null
}

/** The server's lease. */
const LEASE_MS = 45_000

/** When a lease the server just told of lapses, by this computer's clock: a renewal is news of a full
 *  lease, however far the two clocks are apart. */
export function leaseHeardOf(iso: string | null | undefined): number | null {
  const expiresAt = parseIsoMs(iso)
  return expiresAt === null ? null : Math.max(expiresAt, Date.now() + LEASE_MS)
}

export function toActiveRunState(state: string): ActiveAgentRunView['state'] {
  return state === 'offline' || state === 'claimed' || state === 'working' ? state : 'queued'
}

export function toLocalActiveRunView(
  snapshot: ClaimedAgentRunSnapshot,
  existing?: ActiveAgentRunView
): ActiveAgentRunView {
  return {
    runId: snapshot.run_id,
    conversationId: snapshot.conversation_id,
    botId: snapshot.bot_id,
    ownerAccountId: snapshot.owner_account_id,
    state: toActiveRunState(snapshot.state),
    startedAt:
      parseIsoMs(snapshot.started_at) ??
      existing?.startedAt ??
      parseIsoMs(snapshot.created_at) ??
      Date.now(),
    stepLabel: snapshot.current_step_label ?? existing?.stepLabel ?? null,
    triggerMessageId: snapshot.trigger_message_id ?? existing?.triggerMessageId ?? null,
    threadId: existing?.threadId ?? null,
    delegationId:
      snapshot.delegation_id ??
      snapshot.frozen_identity?.discussion?.delegation_id ??
      snapshot.frozen_identity?.discussion_report?.delegation_id ??
      existing?.delegationId ??
      null,
    requesterAccountId: snapshot.requester_account_id ?? existing?.requesterAccountId ?? null,
    leaseExpiresAt: leaseHeardOf(snapshot.lease_expires_at)
  }
}

/** A run as the server lists it. */
export function toListedRunView(
  entry: ActiveAgentRunListEntry,
  existing?: ActiveAgentRunView
): ActiveAgentRunView {
  return {
    runId: entry.run_id,
    conversationId: entry.conversation_id,
    botId: entry.bot_id,
    ownerAccountId: entry.owner_account_id,
    state: entry.status,
    startedAt:
      parseIsoMs(entry.started_at) ?? existing?.startedAt ?? parseIsoMs(entry.created_at) ?? null,
    stepLabel: entry.status === 'offline' ? null : entry.step_label,
    triggerMessageId: entry.trigger_message_id,
    threadId: existing?.threadId ?? null,
    delegationId: entry.delegation_id ?? existing?.delegationId ?? null,
    requesterAccountId: entry.requester_account_id,
    leaseExpiresAt: leaseHeardOf(entry.lease_expires_at)
  }
}

export function toLocalEndedRunView(snapshot: AgentRunSnapshot): EndedAgentRunView {
  const outcome =
    snapshot.state === 'quiet' || snapshot.state === 'failed' || snapshot.state === 'canceled'
      ? snapshot.state
      : 'completed'
  return {
    runId: snapshot.run_id,
    botId: snapshot.bot_id,
    outcome,
    ...(snapshot.failure_code === BOT_REPLY_PUBLISH_FAILED && { replyPublishFailed: true }),
    ...(outcome === 'canceled' && snapshot.cancel_code && { cancelCode: snapshot.cancel_code }),
    replyMessageId: (snapshot.reply_message_id ?? null) as ServerMessageId | null,
    triggerMessageId: snapshot.trigger_message_id ?? null
  }
}
