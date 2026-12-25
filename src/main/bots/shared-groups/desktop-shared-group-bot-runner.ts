// Wires `SharedGroupBotRunner` into desktop `ChatService` and `KnotportRuntimeService`
// so local Bots claim and reply to `@Bot` mentions in 1:1 DMs and unified groups using
// the real Knotport Bot structured session runtime with live step streaming and Bot Items.
import type { Bot } from '../../../shared/bot-types'
import { botEditsWithoutAsking, botRunsCommandsWithoutAsking } from '../bot-session-permission-mode'
import { ConversationIdSchema } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import type { ChatService } from '../../people/chat/chat-service'
import type { ChatSyncClient } from '../../people/chat/chat-sync-client'
import type { WithSyncAuth } from '../../people/people-service'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { OrchestrationDb } from '../../runtime/orchestration/db/orchestration-db'
import {
  createKnotportRuntimeBotAdapter,
  createRuntimeBotItemsPort,
  type DesktopBotRuntimeAdapter
} from './desktop-bot-runtime-adapter'
import { readConversationModelPolicy } from './conversation-model-policy'
import { readDesktopSharedChatMemory } from './desktop-shared-chat-memory'
import { createRecordedRunApi } from './desktop-shared-run-api'
import { DesktopSharedRunRecord } from './desktop-shared-run-record'
import { leftRunOf, settleLeftSharedRuns } from './left-shared-runs'
import { mayStillAskBot } from './shared-turn-authority'
import { sentDelegationLineage } from './shared-run-lineage'
import { followSentDelegationRun } from './sent-delegation-run'
import { createDesktopUcpApprovalFollower } from '../../ucp/desktop-ucp-approval-follower'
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
import type { SharedGroupBotRunnerDeps } from './shared-group-bot-runner-types'
import { createDesktopDiscussionsPort } from '../discussions/desktop-discussions'
import { createDesktopDelegationsPort } from './shared-group-bot-delegation-lifecycle'
import { resolveBotFailoverProvider } from '../bot-provider-failover'
import { botOwnerNoticeHandlers } from '../bot-owner-failover-notice'
import { executeFallbackBotTurn, type SharedBotRunnerSettings } from './desktop-fallback-bot-turn'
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
  getSettings?: () => SharedBotRunnerSettings & RequireSignedOwnerRunsSettings
  ownerCommandVerifier?: OwnerCommandVerifier
  requireSignedOwnerRuns?: boolean | (() => boolean)
  trustStore?: NonOwnerTrustStore
  approvalRegistry?: SharedBotPendingApprovalRegistry
  renewBotHost?: SharedGroupBotRunnerDeps['renewBotHost']
  onError?: (error: unknown) => void
  isCurrentAccount?: () => boolean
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

  const readLedger = (): OrchestrationDb | null =>
    deps.getRuntime?.()?.getOrchestrationDb?.() ?? null
  const record = new DesktopSharedRunRecord({
    chat: deps.chat,
    ledger: readLedger,
    isCurrent,
    onError: logError
  })

  const delegations = createDesktopDelegationsPort(deps.chat.delegations)
  const runner = new SharedGroupBotRunner({
    listBots: deps.listBots,
    getDeviceId: deps.getDeviceId ?? (() => deps.chat.agentRuns.currentDeviceId()?.trim() || null),
    withAuth: deps.withAuth,
    renewBotHost: deps.renewBotHost,
    api: createRecordedRunApi({ chat: deps.chat, chatClient: deps.chatClient, record, isCurrent }),
    onReplyPublishFailed: (claimed) => record.replyPublishFailed(claimed),
    onRunEndedElsewhere: (runId, end) => record.endedElsewhere(runId, end),
    mayStillAsk: (run) => !isCurrent() || mayStillAskBot(deps.chat.snapshot(), run),
    readChatMemory: async ({ claimed, context, beforeSequence }) => {
      const db = readLedger()
      return db && isCurrent()
        ? readDesktopSharedChatMemory({
            chat: deps.chat,
            db,
            claimed,
            context,
            beforeSequence,
            resolveAccountName: deps.resolveAccountName
          })
        : []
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
      getRuntime: () => deps.getRuntime?.() ?? null,
      resolveAccountName: deps.resolveAccountName
    }),
    trustStore: deps.trustStore ?? desktopNonOwnerTrustStore,
    approvalRegistry: deps.approvalRegistry ?? sharedBotPendingApprovals,
    resolveBotName: (conversationId, botId) =>
      resolveDesktopBotDisplayName(deps.chat, conversationId, botId),
    ownerCommandVerifier: deps.ownerCommandVerifier ?? desktopOwnerCommandVerifier,
    policyOptions: (bot) => ({
      editsWithoutAsking: botEditsWithoutAsking(bot, deps.getSettings?.()),
      runsCommandsWithoutAsking: botRunsCommandsWithoutAsking(bot, deps.getSettings?.())
    }),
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
        resolveAccountName: deps.resolveAccountName,
        lineageOf: (delegation) => sentDelegationLineage(readLedger(), delegation)
      })
    : null

  // An order waiting for the owner becomes a Needs you Item with its approval card.
  const ucpApprovals = botItems
    ? createDesktopUcpApprovalFollower({ ...deps, botItems, ensureMemberSessionId })
    : null

  const unsubscribeAgentRuns = deps.chat.agentRuns.onAgentRunEvent((event) => {
    if (isCurrent()) {
      record.heard(event)
    }
    void runner.handleSyncEvent(event).catch(logError)
    void ucpApprovals?.follow(event).catch(logError)
    if (delegationBridge) {
      void followSentDelegationRun({ event, chat: deps.chat, bridge: delegationBridge }).catch(
        logError
      )
    }
  })
  const unsubscribeDelegations =
    delegationBridge && typeof deps.chat.delegations?.onDelegationEvent === 'function'
      ? deps.chat.delegations.onDelegationEvent((event) => {
          void delegationBridge.syncDelegation(event.delegation).catch(logError)
        })
      : () => {}
  // What waits for this computer is claimed first, so that only runs nobody works on count as left.
  const catchUp = async (): Promise<void> => {
    await runner.catchUpPendingRuns()
    const ledger = readLedger()
    const snapshot = deps.chat.snapshot()
    if (!ledger || snapshot.status !== 'ready' || !isCurrent()) {
      return
    }
    await settleLeftSharedRuns({
      ledger,
      ownerAccountId: snapshot.accountId,
      isInHand: (runId) => runner.isInHand(runId),
      listOpenRunIds: async (conversationId) => {
        const listed = await deps.withAuth((auth) =>
          deps.chatClient.listActiveAgentRuns(auth, {
            conversationId: ConversationIdSchema.parse(conversationId)
          })
        )
        return listed.status === 'off' || !isCurrent()
          ? null
          : listed.value.map((run) => run.run_id)
      },
      end: (run) => runner.endLeftRun(leftRunOf(run, snapshot.accountId)),
      onError: logError
    })
  }
  const unsubscribeRealtime = deps.chat.agentRuns.onRealtimeConnected(() => {
    void catchUp().catch(logError)
  })

  return {
    onSignedIn: () => catchUp().catch(logError),
    dispose: () => {
      unsubscribeAgentRuns()
      unsubscribeDelegations()
      unsubscribeRealtime()
      ucpApprovals?.dispose()
      runner.dispose()
    }
  }
}
