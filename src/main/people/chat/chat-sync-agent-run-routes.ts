// Phase 5a HTTP routes for `/v1/cloud/bots/register` and `/v1/cloud/agent-runs/*`.
import {
  parseAgentRunResponse,
  parseClaimedAgentRunResponse,
  parsePendingAgentRunsResponse,
  parseRegisterBotsResponse,
  type AgentRunSnapshot,
  type BotAccessScope,
  type BotAvatarDescriptor,
  type ClaimedAgentRunSnapshot,
  type RegisteredBotSnapshot
} from '../../../shared/conversations/chat-wire'
import {
  parseActiveAgentRunsResponse,
  type ActiveAgentRunListEntry
} from '../../../shared/conversations/agent-run-wire'
import {
  parseBotHostChallenge,
  type BotHostEnvelope,
  type BotHostOperation
} from '../../../shared/conversations/bot-host-wire'
import type { BotId, ConversationId } from '../../../shared/conversations/chat-view'
import type { SyncAuth } from '../people-sync-client'

type HttpCall = (
  auth: SyncAuth,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  signal?: AbortSignal
) => Promise<unknown>

const enc = encodeURIComponent

export type RegisterBotPayload = {
  bot_id: BotId
  display_name: string
  avatar_descriptor: BotAvatarDescriptor
  agent_kind: string
  access_scope: BotAccessScope
  is_default_agent: boolean
  capabilities?: Record<string, unknown>
}

export type RegisterBotsRequest = {
  device_id?: string
  replace_host_bindings?: boolean
  skip_unowned_bots?: boolean
  removed_bot_ids?: readonly BotId[]
  bots: readonly RegisterBotPayload[]
}

export function chatSyncAgentRunRoutes(call: HttpCall) {
  return {
    registerBots: async (
      auth: SyncAuth,
      body: RegisterBotsRequest
    ): Promise<RegisteredBotSnapshot[]> =>
      parseRegisterBotsResponse(await call(auth, 'POST', '/v1/cloud/bots/register', body)).bots,

    requestBotHostChallenge: async (
      auth: SyncAuth,
      args: { operation: BotHostOperation; host_key_id: string },
      signal?: AbortSignal
    ) =>
      parseBotHostChallenge(
        await call(auth, 'POST', '/v1/cloud/bots/host/challenge', args, signal)
      ),

    applyBotHostOperation: (
      auth: SyncAuth,
      operation: BotHostOperation,
      body: BotHostEnvelope,
      signal?: AbortSignal
    ) => call(auth, 'POST', `/v1/cloud/bots/host/${operation}`, body, signal),

    listPendingAgentRuns: async (
      auth: SyncAuth,
      args: { deviceId?: string; limit?: number } = {}
    ): Promise<AgentRunSnapshot[]> => {
      const params = new URLSearchParams()
      if (args.deviceId) {
        params.set('device_id', args.deviceId)
      }
      if (args.limit !== undefined) {
        params.set('limit', String(args.limit))
      }
      const query = params.size > 0 ? `?${params.toString()}` : ''
      return parsePendingAgentRunsResponse(
        await call(auth, 'GET', `/v1/cloud/agent-runs/pending${query}`)
      )
    },

    /** The conversation's runs that have not ended; a server older than the route answers 404. */
    listActiveAgentRuns: async (
      auth: SyncAuth,
      args: { conversationId: ConversationId }
    ): Promise<ActiveAgentRunListEntry[]> =>
      parseActiveAgentRunsResponse(
        await call(
          auth,
          'GET',
          `/v1/cloud/conversations/${enc(args.conversationId)}/agent-runs?state=active`
        )
      ),

    claimAgentRun: async (
      auth: SyncAuth,
      args: { runId: string; deviceId: string }
    ): Promise<ClaimedAgentRunSnapshot> =>
      parseClaimedAgentRunResponse(
        await call(auth, 'POST', '/v1/cloud/agent-runs/desktop/claim', {
          run_id: args.runId,
          device_id: args.deviceId
        })
      ),

    heartbeatAgentRun: async (
      auth: SyncAuth,
      args: {
        runId: string
        leaseToken: string
        state?: 'working' | 'claimed'
        stepLabel?: string | null
      }
    ): Promise<ClaimedAgentRunSnapshot> =>
      parseClaimedAgentRunResponse(
        await call(auth, 'POST', `/v1/cloud/agent-runs/${enc(args.runId)}/heartbeat`, {
          lease_token: args.leaseToken,
          state: args.state ?? 'working',
          ...(args.stepLabel !== undefined ? { step_label: args.stepLabel } : {})
        })
      ),

    completeAgentRun: async (
      auth: SyncAuth,
      args: {
        runId: string
        leaseToken: string
        outcome: 'quiet' | 'failed'
        failureCode?: string | null
      }
    ): Promise<AgentRunSnapshot> =>
      parseAgentRunResponse(
        await call(auth, 'POST', `/v1/cloud/agent-runs/${enc(args.runId)}/complete`, {
          lease_token: args.leaseToken,
          outcome: args.outcome,
          failure_code: args.failureCode ?? null
        })
      ),

    /** With `includeChildren`, also stops the open runs that follow from this one, at any depth and as
     *  far as the caller may; a server older than the option stops this run alone. */
    cancelAgentRun: async (
      auth: SyncAuth,
      args: { runId: string; includeChildren?: boolean }
    ): Promise<AgentRunSnapshot> =>
      parseAgentRunResponse(
        await call(
          auth,
          'POST',
          `/v1/cloud/agent-runs/${enc(args.runId)}/cancel`,
          args.includeChildren ? { include_children: true } : {}
        )
      )
  }
}
