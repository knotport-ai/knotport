import { BOT_REPLY_PUBLISH_FAILED } from '../../../shared/conversations/agent-run-wire'
// Wires `SharedGroupBotRunner` into desktop `ChatService` and `KnotportRuntimeService`
// so local Bots claim and reply to `@Bot` mentions in 1:1 DMs and unified groups using
// the real Knotport Bot structured session runtime with live step streaming and Bot Items.
import type { Bot } from '../../../shared/bot-types'
import type { AccountId } from '../../../shared/conversations/people'
import type { ChatService } from '../../people/chat/chat-service'
import type { ChatSyncClient } from '../../people/chat/chat-sync-client'
import type { WithSyncAuth } from '../../people/people-service'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { BotConversationModelPolicy } from '../../../shared/bots/bot-model-chain'
import type { resolveCommitMessageSettings } from '../../text-generation/commit-message-text-generation'
import {
  createKnotportRuntimeBotAdapter,
  createRuntimeBotItemsPort,
  type DesktopBotRuntimeAdapter
} from './desktop-bot-runtime-adapter'
import { resolveDesktopBotConversationScope } from './desktop-bot-conversation-scope'
import {
  createDesktopBotSessionBindings,
  createDesktopDelegationItemBridge,
  readDesktopConversationContext,
  resolveDesktopBotDisplayName
} from './desktop-shared-group-bot-context'
import {
  createDesktopDirectOwnerIntroductionReader,
  type ReadSharedOwnerProfile
} from './desktop-direct-owner-introduction'
import { createDesktopTriggerBursts } from './desktop-trigger-bursts'
import { desktopNonOwnerTrustStore, type NonOwnerTrustStore } from './non-owner-trust-store'
import {
  sharedBotPendingApprovals,
  type SharedBotPendingApprovalRegistry
} from './shared-bot-pending-approvals'
import type { SharedGroupBotItemsPort } from './shared-group-bot-item-projector'
import { SharedGroupBotRunner } from './shared-group-bot-runner'
import { createDesktopDiscussionsPort } from '../discussions/desktop-discussions'
import { createDesktopDelegationsPort } from './shared-group-bot-delegation-lifecycle'
import { resolveBotFailoverProvider } from '../bot-provider-failover'
import { botOwnerNoticeHandlers } from '../bot-owner-failover-notice'
import { executeFallbackBotTurn } from './desktop-fallback-bot-turn'
import {
  isRequireSignedOwnerRunsEnabled,
  type RequireSignedOwnerRunsSettings
} from '../../../shared/settings/require-signed-owner-runs'
import {
  desktopOwnerCommandVerifier,
  type OwnerCommandVerifier
} from '../../security/owner-command-verifier'

export type { DesktopBotRuntimeAdapter } from './desktop-bot-runtime-adapter'
export { createKnotportRuntimeBotAdapter } from './desktop-bot-runtime-adapter'
export { executeFallbackBotTurn } from './desktop-fallback-bot-turn'

export type DesktopSharedGroupBotRunnerHandle = {
  onSignedIn: () => Promise<void>
  dispose: () => void
}

/** The owner's local pick for the bot in the conversation, a group or a 1:1 chat alike; a runtime
 *  without the store (a host still starting) leaves the conversation on the bot's own primary and fallbacks. */
export function readConversationModelPolicy(
  runtime: KnotportRuntimeService | null,
  botId: string,
  conversationId: string
): BotConversationModelPolicy | null {
  return runtime && 'botModelPolicies' in runtime
    ? runtime.botModelPolicies.get(botId, conversationId)
    : null
}

export function createDesktopSharedGroupBotRunner(deps: {
  chat: ChatService
  chatClient: ChatSyncClient
  withAuth: WithSyncAuth
  getDeviceId?: () => string | null
  listBots: () => readonly Bot[]
  resolveAccountName?: (accountId: AccountId) => string | null
  readSharedOwnerProfile?: ReadSharedOwnerProfile
  getRuntime?: () => KnotportRuntimeService | null
  runtimeAdapter?: DesktopBotRuntimeAdapter
  getSettings?: () => Parameters<typeof resolveCommitMessageSettings>[0] &
    RequireSignedOwnerRunsSettings
  ownerCommandVerifier?: OwnerCommandVerifier
  requireSignedOwnerRuns?: boolean | (() => boolean)
  trustStore?: NonOwnerTrustStore
  approvalRegistry?: SharedBotPendingApprovalRegistry
  onError?: (error: unknown) => void
  isCurrentAccount?: () => boolean
  canonicalBotHost?: boolean
}): DesktopSharedGroupBotRunnerHandle {
  const isCurrent = deps.isCurrentAccount ?? (() => true)
  const logError = (error: unknown): void =>
    deps.onError ? deps.onError(error) : console.warn('[shared-group-bot-runner] error:', error)

  let cachedRuntime: KnotportRuntimeService | null = null
  let cachedAdapter: DesktopBotRuntimeAdapter | null = null
  const resolveRuntimeAdapter = (): DesktopBotRuntimeAdapter | null => {
    if (deps.runtimeAdapter) {
      return deps.runtimeAdapter
    }
    const runtime = deps.getRuntime?.() ?? null
    if (!runtime) {
      return null
    }
    if (runtime !== cachedRuntime || !cachedAdapter) {
      cachedRuntime = runtime
      cachedAdapter = createKnotportRuntimeBotAdapter(runtime)
    }
    return cachedAdapter
  }

  const botItems: SharedGroupBotItemsPort | undefined =
    deps.runtimeAdapter?.botItems ??
    (deps.getRuntime ? createRuntimeBotItemsPort(deps.getRuntime) : undefined)

  const { getSessionBinding, setSessionBinding, ensureMemberSessionId } =
    createDesktopBotSessionBindings(deps.chat, isCurrent)

  const delegations = createDesktopDelegationsPort(deps.chat.delegations)
  const runner = new SharedGroupBotRunner({
    listBots: deps.listBots,
    getDeviceId: deps.getDeviceId ?? (() => deps.chat.agentRuns.currentDeviceId()?.trim() || null),
    withAuth: deps.withAuth,
    api: {
      listPendingAgentRuns: (auth, args) => deps.chatClient.listPendingAgentRuns(auth, args),
      claimAgentRun: async (auth, args) => {
        const claimed = await deps.chatClient.claimAgentRun(auth, args)
        if (isCurrent()) {
          deps.chat.agentRuns.upsertLocalActiveRun?.(claimed)
        }
        return claimed
      },
      heartbeatAgentRun: async (auth, args) => {
        const updated = await deps.chatClient.heartbeatAgentRun(auth, args)
        if (!isCurrent()) {
          return updated
        }
        if (updated?.conversation_id && updated.run_id && updated.bot_id) {
          deps.chat.agentRuns.upsertLocalActiveRun?.(updated)
        } else {
          deps.chat.agentRuns.updateLocalActiveRun?.(args.runId, {
            state: args.state ?? 'working',
            ...(args.stepLabel !== undefined ? { stepLabel: args.stepLabel } : {})
          })
        }
        return updated
      },
      completeAgentRun: async (auth, args) => {
        const ended = await deps.chatClient.completeAgentRun(auth, args)
        if (isCurrent()) {
          deps.chat.agentRuns.recordLocalRunEnded?.(ended)
        }
        return ended
      },
      sendBotReply: async (auth, args) => {
        const snapshot = await deps.chatClient.sendMessage(auth, {
          conversationId: args.conversationId,
          clientMessageId: args.clientMessageId,
          body: args.body,
          kind: 'bot_reply',
          senderBotId: args.senderBotId,
          runId: args.runId,
          leaseToken: args.leaseToken,
          metadata: args.metadata
        })
        if (isCurrent() && typeof deps.chat.agentRuns.recordBotReplyMessage === 'function') {
          const mirroredSnapshot =
            snapshot && typeof snapshot === 'object' && 'conversation_id' in snapshot
              ? { ...snapshot, metadata: { ...args.metadata, ...snapshot.metadata } }
              : snapshot
          await deps.chat.agentRuns.recordBotReplyMessage(mirroredSnapshot).catch(() => undefined)
        }
        return snapshot
      }
    },
    onReplyPublishFailed: (claimed) => {
      if (isCurrent()) {
        deps.chat.agentRuns.recordLocalRunEnded?.({
          ...claimed,
          state: 'failed',
          reply_message_id: null,
          failure_code: BOT_REPLY_PUBLISH_FAILED,
          completed_at: new Date().toISOString(),
          offline_notified_at: null
        })
      }
    },
    getSessionBinding,
    setSessionBinding,
    triggerBursts: createDesktopTriggerBursts(deps.chat),
    readConversationContext: (conversationId, triggerMessageId, selfBotId, sequence, through) =>
      readDesktopConversationContext({
        chat: deps.chat,
        conversationId,
        triggerMessageId,
        triggerSequence: sequence,
        throughSequence: through,
        selfBotId,
        resolveAccountName: deps.resolveAccountName
      }),
    resolveDirectOwnerIntroduction: createDesktopDirectOwnerIntroductionReader(
      deps.chat,
      isCurrent,
      deps.readSharedOwnerProfile,
      deps.resolveAccountName
    ),
    resolveConversationScope: async (request) => {
      const snapshot = deps.chat.snapshot()
      return snapshot.status === 'ready' && isCurrent()
        ? resolveDesktopBotConversationScope(
            deps.getRuntime?.() ?? null,
            snapshot.accountId,
            request
          )
        : null
    },
    executeTurn: async (input) => {
      if (!isCurrent()) {
        throw new Error('The People account changed before starting the Bot turn')
      }
      const adapter = resolveRuntimeAdapter()
      if (adapter) {
        return await adapter.runTurn(input)
      }
      if (!deps.getSettings) {
        throw new Error('Knotport runtime and local agent settings unavailable')
      }
      return await executeFallbackBotTurn(input, deps.getSettings)
    },
    resolveFailoverProvider: async (args) => {
      const runtime = deps.getRuntime?.() ?? null
      if (!runtime || !isCurrent()) {
        return null
      }
      return resolveBotFailoverProvider(runtime, {
        currentAgent: args.currentAgent,
        excludeAgents: args.triedProviders,
        forceSwitch: args.reason === 'reactive',
        turnPolicy: args.turnPolicy,
        cause: args.cause,
        ...(args.plan ? { plan: args.plan } : {})
      })
    },
    // Read on this computer at each turn; nothing about it reaches the conversation's server.
    resolveModelPolicy: (botId, conversationId) =>
      readConversationModelPolicy(deps.getRuntime?.() ?? null, botId, conversationId),
    // Both notices stay on this device, in the bot's Home chat: the conversation's other members
    // never learn which provider answered, why it changed, or why a reply failed.
    ...botOwnerNoticeHandlers({
      getRuntime: deps.getRuntime,
      listBots: deps.listBots,
      isCurrent,
      onError: logError
    }),
    stopSession: async (sessionId) => {
      const adapter = resolveRuntimeAdapter()
      if (adapter) {
        await adapter.stopSession(sessionId)
      }
    },
    ...(botItems ? { botItems } : {}),
    ...(delegations ? { delegations } : {}),
    discussions: createDesktopDiscussionsPort({
      chat: deps.chat,
      cancelAgentRun: (runId) =>
        deps.withAuth((auth) => deps.chatClient.cancelAgentRun(auth, { runId })),
      listBots: deps.listBots,
      getRuntime: () => deps.getRuntime?.() ?? null,
      resolveAccountName: deps.resolveAccountName
    }),
    trustStore: deps.trustStore ?? desktopNonOwnerTrustStore,
    approvalRegistry: deps.approvalRegistry ?? sharedBotPendingApprovals,
    resolveBotName: (conversationId, botId) =>
      resolveDesktopBotDisplayName(deps.chat, conversationId, botId),
    ownerCommandVerifier: deps.ownerCommandVerifier ?? desktopOwnerCommandVerifier,
    policyOptions: () => ({ restrictOwnerToConversation: deps.canonicalBotHost }),
    requireSignedOwnerRuns:
      deps.requireSignedOwnerRuns ??
      (deps.getSettings ? () => isRequireSignedOwnerRunsEnabled(deps.getSettings?.()) : undefined),
    onError: logError
  })

  const delegationBridge = botItems
    ? createDesktopDelegationItemBridge({
        chat: deps.chat,
        botItems,
        listBots: deps.listBots,
        ensureMemberSessionId,
        resolveAccountName: deps.resolveAccountName
      })
    : null

  const unsubscribeAgentRuns = deps.chat.agentRuns.onAgentRunEvent((event) => {
    void runner.handleSyncEvent(event).catch(logError)
  })
  const unsubscribeDelegations =
    delegationBridge && typeof deps.chat.delegations?.onDelegationEvent === 'function'
      ? deps.chat.delegations.onDelegationEvent((event) => {
          void delegationBridge.syncDelegation(event.delegation).catch(logError)
        })
      : () => {}
  const unsubscribeRealtime = deps.chat.agentRuns.onRealtimeConnected(() => {
    void runner.catchUpPendingRuns().catch(logError)
  })

  return {
    onSignedIn: async () => {
      await runner.catchUpPendingRuns().catch(logError)
    },
    dispose: () => {
      unsubscribeAgentRuns()
      unsubscribeDelegations()
      unsubscribeRealtime()
      runner.dispose()
    }
  }
}
