import {
  SHARE_BY_ENVELOPE_SESSION,
  SHARE_BY_SESSION
} from '../../../../../../shared/bots/bot-share-rpc-methods'
// Do not gate queued-card actions on queued-messages.v2: hosts without it still publish unsent cards. Older pre-queue/edit hosts lack the methods.

import { defineMethod } from '../../../core'
import {
  requireStructuredSessionHost as requireSessionHost,
  verifiedOwnerChatAuthority,
  requireStructuredCleanupHost,
  structuredCallerFor as callerFor
} from '../creation/structured-agent-session-gate'
import { botChatOwner } from './structured-agent-session-bot-chat-owner'
import { clientReadsStructuredSessionAgent } from '../structured-agent-session-policy'
import {
  QueuedMessageActionParams,
  QueuedMessagesResumeParams
} from '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-params'
import { QueuedMessagesSendAllParams } from '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-core-params'
import '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-continue-params'
import '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-rename-params'
import {
  QueuedMessageMoveParams,
  QueuedMessageUpdateParams,
  QueuedMessageEditHoldParams
} from '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-queued-edit-params'
import { typedByOf } from '../../../callers/rpc-caller-typed-by'
import { readsQueuedImageCards } from '../attachments/structured-agent-session-queued-image-capability'

export const STRUCTURED_AGENT_SESSION_QUEUED_METHODS = [
  defineMethod({
    name: 'agentSession.queuedMessageUpdate',
    permission: 'workspace',
    share: SHARE_BY_ENVELOPE_SESSION,
    params: QueuedMessageUpdateParams,
    handler: async (params, ctx) => {
      // A changed card is the editor's words now: it posts as whoever typed the edit.
      const sessionId = params.envelope.sessionId
      const host = requireSessionHost(ctx, sessionId)
      const currentOwner = verifiedOwnerChatAuthority(ctx)
      const device = currentOwner && ctx.pairedOwnerExecution ? ctx.pairedOwnerExecution : undefined
      const typedBy = device
        ? { by: 'device' as const, deviceId: device.deviceId, own: true }
        : typedByOf(ctx)
      return host.queuedMessageUpdate(callerFor(ctx), {
        ...params,
        ...(typedBy ? { typedBy } : {}),
        queuedImageCards: readsQueuedImageCards(ctx)
      })
    }
  }),
  defineMethod({
    name: 'agentSession.queuedMessageEditHold',
    permission: 'workspace',
    share: SHARE_BY_SESSION,
    params: QueuedMessageEditHoldParams,
    handler: async (params, ctx) => {
      // Releasing a lease is cleanup: no admission condition may strand it until its deadline.
      const host =
        params.action === 'release'
          ? requireStructuredCleanupHost(ctx)
          : requireSessionHost(ctx, params.sessionId)
      return host.queuedMessageEditHold(callerFor(ctx), params)
    }
  }),
  defineMethod({
    name: 'agentSession.queuedMessageSend',
    permission: 'workspace',
    share: SHARE_BY_ENVELOPE_SESSION,
    params: QueuedMessageActionParams,
    handler: async (params, ctx) => {
      const sessionId = params.envelope.sessionId
      const host = requireSessionHost(ctx, sessionId)
      const { bot, ownsChat } = botChatOwner(ctx, host, sessionId)
      return host.queuedMessageSend(
        // A card picked for another agent switches the chat to it, so this client must use it too.
        { ...callerFor(ctx), readsAgent: (agent) => clientReadsStructuredSessionAgent(ctx, agent) },
        // The owner's own press may put their bot's queued message into the running turn.
        {
          envelope: params.envelope,
          messageId: params.messageId,
          ...(bot && ownsChat() ? { owner: { botId: bot.id, verify: ownsChat } } : {})
        }
      )
    }
  }),
  defineMethod({
    name: 'agentSession.queuedMessagesSendAll',
    permission: 'workspace',
    share: SHARE_BY_ENVELOPE_SESSION,
    params: QueuedMessagesSendAllParams,
    handler: async (params, ctx) =>
      requireSessionHost(ctx, params.envelope.sessionId).queuedMessagesSendAll(
        callerFor(ctx),
        params
      )
  }),
  defineMethod({
    name: 'agentSession.queuedMessageDelete',
    permission: 'workspace',
    share: SHARE_BY_ENVELOPE_SESSION,
    params: QueuedMessageActionParams,
    handler: async (params, ctx) =>
      requireSessionHost(ctx, params.envelope.sessionId).queuedMessageDelete(callerFor(ctx), params)
  }),
  defineMethod({
    name: 'agentSession.queuedMessageMove',
    permission: 'workspace',
    share: SHARE_BY_ENVELOPE_SESSION,
    params: QueuedMessageMoveParams,
    handler: async (params, ctx) =>
      requireSessionHost(ctx, params.envelope.sessionId).queuedMessageMove(callerFor(ctx), params)
  }),
  defineMethod({
    name: 'agentSession.queuedMessagesResume',
    permission: 'workspace',
    share: SHARE_BY_ENVELOPE_SESSION,
    params: QueuedMessagesResumeParams,
    handler: async (params, ctx) =>
      requireSessionHost(ctx, params.envelope.sessionId).queuedMessagesResume(
        callerFor(ctx),
        params
      )
  })
]
