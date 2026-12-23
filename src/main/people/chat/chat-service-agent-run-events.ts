import { BOT_REPLY_PUBLISH_FAILED } from '../../../shared/conversations/agent-run-wire'
import {
  applyEffectiveAgentRunStates,
  type AgentRunBotMemberLike
} from '../../../shared/conversations/agent-run-state'
import type {
  ActiveAgentRunView,
  ConversationId,
  ServerMessageId
} from '../../../shared/conversations/chat-view'
import type { ParsedChatSyncEvent } from '../../../shared/conversations/chat-wire'
import type { AgentRunBook } from './agent-run-book'
import { leaseHeardOf, parseIsoMs, toActiveRunState } from './agent-run-views'

export function applyAgentRunSyncEvent(
  event: ParsedChatSyncEvent,
  book: Pick<AgentRunBook, 'get' | 'upsertRun' | 'recordEndedRun'>
): ConversationId | null {
  switch (event.kind) {
    case 'agent_run.queued': {
      const { run } = event
      const existing = book.get(run.conversation_id, run.run_id)
      return book.upsertRun(
        {
          runId: run.run_id,
          conversationId: run.conversation_id,
          botId: run.bot_id,
          ownerAccountId: run.owner_account_id,
          state: toActiveRunState(run.state),
          startedAt: existing?.startedAt ?? parseIsoMs(run.created_at) ?? Date.now(),
          stepLabel: existing?.stepLabel ?? null,
          triggerMessageId: run.trigger_message_id,
          threadId: existing?.threadId ?? null,
          delegationId: run.delegation_id ?? existing?.delegationId ?? null,
          requesterAccountId: run.requester_account_id,
          leaseExpiresAt: null
        },
        'queued',
        run.version
      )
    }
    case 'agent_run.progress': {
      const { progress: p } = event
      if (
        p.state === 'completed' ||
        p.state === 'quiet' ||
        p.state === 'failed' ||
        p.state === 'canceled'
      ) {
        return book.recordEndedRun(
          p.conversation_id,
          {
            runId: p.run_id,
            botId: p.bot_id,
            outcome: p.state,
            replyMessageId: null,
            triggerMessageId: p.trigger_message_id ?? null
          },
          'ended',
          p.version
        )
      }
      const existing = book.get(p.conversation_id, p.run_id)
      const isOffline = p.state === 'offline'
      return book.upsertRun(
        {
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
          delegationId: p.delegation_id ?? existing?.delegationId ?? null,
          requesterAccountId: existing?.requesterAccountId ?? null,
          leaseExpiresAt: isOffline ? null : leaseHeardOf(p.lease_expires_at)
        },
        'progress',
        p.version
      )
    }
    case 'agent_run.offline': {
      const { offline: o } = event
      const existing = book.get(o.conversation_id, o.run_id)
      return book.upsertRun(
        {
          runId: o.run_id,
          conversationId: o.conversation_id,
          botId: o.bot_id,
          ownerAccountId: o.owner_account_id,
          state: 'offline',
          startedAt: existing?.startedAt ?? null,
          stepLabel: null,
          triggerMessageId: o.trigger_message_id ?? existing?.triggerMessageId ?? null,
          threadId: existing?.threadId ?? null,
          delegationId: o.delegation_id ?? existing?.delegationId ?? null,
          requesterAccountId: existing?.requesterAccountId ?? null,
          leaseExpiresAt: null
        },
        'progress',
        o.version
      )
    }
    case 'agent_run.completed':
      return book.recordEndedRun(
        event.completed.conversation_id,
        {
          runId: event.completed.run_id,
          botId: event.completed.bot_id,
          outcome: event.completed.outcome,
          ...(event.completed.failure_code === BOT_REPLY_PUBLISH_FAILED && {
            replyPublishFailed: true
          }),
          replyMessageId: (event.completed.reply_message_id ?? null) as ServerMessageId | null,
          triggerMessageId: event.completed.trigger_message_id ?? null
        },
        'ended',
        event.completed.version
      )
    case 'agent_run.canceled':
      return book.recordEndedRun(
        event.canceled.conversation_id,
        {
          runId: event.canceled.run_id,
          botId: event.canceled.bot_id,
          outcome: 'canceled',
          ...(event.canceled.cancel_code && { cancelCode: event.canceled.cancel_code }),
          replyMessageId: null,
          triggerMessageId: event.canceled.trigger_message_id ?? null
        },
        'ended',
        event.canceled.version
      )
    // Other sync events are handled outside the run projection.
    case 'conversation.created':
    case 'conversation.updated':
    case 'delegation.created':
    case 'delegation.updated':
    case 'discussion.updated':
    case 'discussion.signoff_policy.updated':
    case 'delivery_cursor.updated':
    case 'membership.left':
    case 'membership.removed':
    case 'message.created':
    case 'message.edited':
    case 'message.deleted':
    case 'read_cursor.updated':
    case 'conversation.preferences_updated':
    case 'unknown':
      return null
  }
}

export function snapshotProjectedActiveRuns(
  book: Pick<AgentRunBook, 'conversations' | 'activeIn'>,
  botMembersByConversation?: ReadonlyMap<ConversationId, readonly AgentRunBotMemberLike[]>
): Partial<Record<ConversationId, ActiveAgentRunView[]>> {
  const result: Partial<Record<ConversationId, ActiveAgentRunView[]>> = {}
  for (const conversationId of book.conversations()) {
    const runs = book.activeIn(conversationId)
    if (runs.length > 0) {
      result[conversationId] = botMembersByConversation
        ? applyEffectiveAgentRunStates(runs, botMembersByConversation.get(conversationId))
        : runs
    }
  }
  return result
}

export function reconcileActiveAgentRuns(args: {
  book: AgentRunBook
  botHostOnlineByKey: Map<string, boolean>
  conversations: Iterable<{
    id: ConversationId
    botMembers?: readonly AgentRunBotMemberLike[]
  }>
  isBootstrap?: boolean
  isPresenceSync?: boolean
}): ConversationId[] {
  const { book, botHostOnlineByKey, conversations, isBootstrap, isPresenceSync } = args
  const changed = new Set<ConversationId>()
  if (isBootstrap) {
    for (const conversationId of book.conversations()) {
      for (const { runId } of book.activeIn(conversationId)) {
        if (!book.isLocal(runId)) {
          book.dropActiveRun(conversationId, runId)
          changed.add(conversationId)
        }
      }
    }
  }
  for (const conv of conversations) {
    for (const member of conv.botMembers ?? []) {
      const key = `${conv.id}:${member.botId}`
      const prevOnline = botHostOnlineByKey.get(key)
      botHostOnlineByKey.set(key, member.hostOnline)
      for (const run of book.activeIn(conv.id)) {
        if (run.botId !== member.botId) {
          continue
        }
        if (member.membershipState !== 'active') {
          book.dropActiveRun(conv.id, run.runId)
          changed.add(conv.id)
        } else if (
          member.hostOnline === false &&
          run.state !== 'offline' &&
          (run.state === 'queued' || prevOnline === true || Boolean(isPresenceSync))
        ) {
          book.amendRun({ ...run, state: 'offline', stepLabel: null, leaseExpiresAt: null })
          changed.add(conv.id)
        }
      }
    }
  }
  return [...changed]
}
