import { BOT_REPLY_PUBLISH_FAILED } from '../../../shared/conversations/agent-run-wire'
import {
  applyEffectiveAgentRunStates,
  type AgentRunBotMemberLike
} from '../../../shared/conversations/agent-run-state'
import type {
  ActiveAgentRunView,
  ConversationId,
  EndedAgentRunView,
  ServerMessageId
} from '../../../shared/conversations/chat-view'
import type {
  AgentRunSnapshot,
  ClaimedAgentRunSnapshot,
  ParsedChatSyncEvent
} from '../../../shared/conversations/chat-wire'

export function parseIsoMs(iso: string | null | undefined): number | null {
  const ms = iso ? Date.parse(iso) : Number.NaN
  return Number.isFinite(ms) ? ms : null
}

export function toActiveRunState(state: string): ActiveAgentRunView['state'] {
  return state === 'offline' || state === 'claimed' || state === 'working' ? state : 'queued'
}

export function applyAgentRunSyncEvent(
  event: ParsedChatSyncEvent,
  ops: {
    getExisting: (conversationId: ConversationId, runId: string) => ActiveAgentRunView | undefined
    upsertRun: (run: ActiveAgentRunView) => ConversationId
    recordEndedRun: (
      conversationId: ConversationId,
      entry: EndedAgentRunView
    ) => ConversationId | null
  }
): ConversationId | null {
  switch (event.kind) {
    case 'agent_run.queued': {
      const { run } = event
      const existing = ops.getExisting(run.conversation_id, run.run_id)
      return ops.upsertRun({
        runId: run.run_id,
        conversationId: run.conversation_id,
        botId: run.bot_id,
        ownerAccountId: run.owner_account_id,
        state: toActiveRunState(run.state),
        startedAt: existing?.startedAt ?? parseIsoMs(run.created_at) ?? Date.now(),
        stepLabel: existing?.stepLabel ?? null,
        triggerMessageId: run.trigger_message_id,
        threadId: existing?.threadId ?? null,
        delegationId: run.delegation_id ?? existing?.delegationId ?? null
      })
    }
    case 'agent_run.progress': {
      const { progress: p } = event
      if (
        p.state === 'completed' ||
        p.state === 'quiet' ||
        p.state === 'failed' ||
        p.state === 'canceled'
      ) {
        return ops.recordEndedRun(p.conversation_id, {
          runId: p.run_id,
          botId: p.bot_id,
          outcome: p.state,
          replyMessageId: null,
          triggerMessageId: p.trigger_message_id ?? null
        })
      }
      const existing = ops.getExisting(p.conversation_id, p.run_id)
      const isOffline = p.state === 'offline'
      return ops.upsertRun({
        runId: p.run_id,
        conversationId: p.conversation_id,
        botId: p.bot_id,
        ownerAccountId: p.owner_account_id,
        state: p.state,
        startedAt: isOffline
          ? (parseIsoMs(p.started_at) ?? existing?.startedAt ?? null)
          : (parseIsoMs(p.started_at) ?? existing?.startedAt ?? Date.now()),
        stepLabel: isOffline ? null : (p.step_label ?? existing?.stepLabel ?? null),
        triggerMessageId: p.trigger_message_id ?? existing?.triggerMessageId ?? null,
        threadId: existing?.threadId ?? null,
        delegationId: p.delegation_id ?? existing?.delegationId ?? null
      })
    }
    case 'agent_run.offline': {
      const { offline: o } = event
      const existing = ops.getExisting(o.conversation_id, o.run_id)
      return ops.upsertRun({
        runId: o.run_id,
        conversationId: o.conversation_id,
        botId: o.bot_id,
        ownerAccountId: o.owner_account_id,
        state: 'offline',
        startedAt: existing?.startedAt ?? null,
        stepLabel: null,
        triggerMessageId: o.trigger_message_id ?? existing?.triggerMessageId ?? null,
        threadId: existing?.threadId ?? null,
        delegationId: o.delegation_id ?? existing?.delegationId ?? null
      })
    }
    case 'agent_run.completed':
      return ops.recordEndedRun(event.completed.conversation_id, {
        runId: event.completed.run_id,
        botId: event.completed.bot_id,
        outcome: event.completed.outcome,
        ...(event.completed.failure_code === BOT_REPLY_PUBLISH_FAILED && {
          replyPublishFailed: true
        }),
        replyMessageId: (event.completed.reply_message_id ?? null) as ServerMessageId | null,
        triggerMessageId: event.completed.trigger_message_id ?? null
      })
    case 'agent_run.canceled':
      return ops.recordEndedRun(event.canceled.conversation_id, {
        runId: event.canceled.run_id,
        botId: event.canceled.bot_id,
        outcome: 'canceled',
        replyMessageId: null,
        triggerMessageId: event.canceled.trigger_message_id ?? null
      })
    // Other sync events are handled outside the run projection.
    case 'conversation.created':
    case 'conversation.updated':
    case 'delegation.created':
    case 'delegation.updated':
    case 'discussion.updated':
    case 'delivery_cursor.updated':
    case 'membership.left':
    case 'membership.removed':
    case 'message.created':
    case 'message.edited':
    case 'message.deleted':
    case 'read_cursor.updated':
    case 'unknown':
      return null
  }
}

export function snapshotProjectedActiveRuns(
  activeRuns: Map<ConversationId, Map<string, ActiveAgentRunView>>,
  botMembersByConversation?: ReadonlyMap<ConversationId, readonly AgentRunBotMemberLike[]>
): Partial<Record<ConversationId, ActiveAgentRunView[]>> {
  const result: Partial<Record<ConversationId, ActiveAgentRunView[]>> = {}
  for (const [conversationId, entries] of activeRuns) {
    if (entries.size === 0) {
      continue
    }
    const runs = [...entries.values()]
    result[conversationId] = botMembersByConversation
      ? applyEffectiveAgentRunStates(runs, botMembersByConversation.get(conversationId))
      : runs
  }
  return result
}

export function reconcileActiveAgentRuns(args: {
  activeRuns: Map<ConversationId, Map<string, ActiveAgentRunView>>
  localRunIds: Set<string>
  botHostOnlineByKey: Map<string, boolean>
  conversations: Iterable<{
    id: ConversationId
    botMembers?: readonly AgentRunBotMemberLike[]
  }>
  isBootstrap?: boolean
  isPresenceSync?: boolean
}): ConversationId[] {
  const {
    activeRuns,
    localRunIds,
    botHostOnlineByKey,
    conversations,
    isBootstrap,
    isPresenceSync
  } = args
  const changed = new Set<ConversationId>()
  if (isBootstrap) {
    for (const [conversationId, bucket] of activeRuns) {
      for (const runId of bucket.keys()) {
        if (!localRunIds.has(runId)) {
          bucket.delete(runId)
          changed.add(conversationId)
        }
      }
      if (bucket.size === 0) {
        activeRuns.delete(conversationId)
      }
    }
  }
  for (const conv of conversations) {
    const botMembers = conv.botMembers
    if (!botMembers || botMembers.length === 0) {
      continue
    }
    const bucket = activeRuns.get(conv.id)
    for (const member of botMembers) {
      const key = `${conv.id}:${member.botId}`
      const prevOnline = botHostOnlineByKey.get(key)
      botHostOnlineByKey.set(key, member.hostOnline)
      if (!bucket) {
        continue
      }
      for (const [runId, run] of bucket) {
        if (run.botId !== member.botId) {
          continue
        }
        if (member.membershipState !== 'active') {
          bucket.delete(runId)
          localRunIds.delete(runId)
          changed.add(conv.id)
          continue
        }
        if (member.hostOnline === false && run.state !== 'offline') {
          if (run.state === 'queued' || prevOnline === true || Boolean(isPresenceSync)) {
            bucket.set(runId, { ...run, state: 'offline', stepLabel: null })
            changed.add(conv.id)
          }
        }
      }
    }
    if (bucket && bucket.size === 0) {
      activeRuns.delete(conv.id)
    }
  }
  return [...changed]
}

export function snapshotMapValues<T>(
  source: Map<ConversationId, Map<string, T>>
): Partial<Record<ConversationId, T[]>> {
  const result: Partial<Record<ConversationId, T[]>> = {}
  for (const [conversationId, entries] of source) {
    if (entries.size > 0) {
      result[conversationId] = [...entries.values()]
    }
  }
  return result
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
      null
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
    replyMessageId: (snapshot.reply_message_id ?? null) as ServerMessageId | null,
    triggerMessageId: snapshot.trigger_message_id ?? null
  }
}
