// Wires `SharedGroupBotRunner` into desktop `ChatService` and `KnotportRuntimeService`
// so local Bots claim and reply to `@Bot` mentions in 1:1 DMs and unified groups using
// the real Knotport Bot structured session runtime with live step streaming and Bot Items.
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import type { AccountId } from '../../../shared/conversations/people'
import {
  ensureAccountConversationScope,
  readConversationScopeMemory
} from '../../conversations/conversation-scope'
import type { ChatService } from '../../people/chat/chat-service'
import type { ChatSyncClient } from '../../people/chat/chat-sync-client'
import type { WithSyncAuth } from '../../people/people-service'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { runGenerationRequest } from '../../text-generation/agent-generation-request'
import { resolveCommitMessageSettings } from '../../text-generation/commit-message-text-generation'
import { prepareLocalCommitMessageAgentEnv } from '../../text-generation/execution/commit-message-agent-environment'
import { spawnSourceControlAgent } from '../../text-generation/execution/source-control-agent-launch'
import {
  createKnotportRuntimeBotAdapter,
  createRuntimeBotItemsPort,
  type DesktopBotRuntimeAdapter
} from './desktop-bot-runtime-adapter'
import {
  createDesktopBotSessionBindings,
  createDesktopDelegationItemBridge,
  readDesktopConversationContext,
  resolveDesktopBotDisplayName
} from './desktop-shared-group-bot-context'
import { createDesktopDirectOwnerIntroductionReader } from './desktop-direct-owner-introduction'
import { desktopNonOwnerTrustStore, type NonOwnerTrustStore } from './non-owner-trust-store'
import {
  sharedBotPendingApprovals,
  type SharedBotPendingApprovalRegistry
} from './shared-bot-pending-approvals'
import type { SharedGroupBotItemsPort } from './shared-group-bot-item-projector'
import { SharedGroupBotRunner } from './shared-group-bot-runner'
import { createDesktopDelegationsPort } from './shared-group-bot-delegation-lifecycle'
import { assertConfinedBotAgentSupported } from './non-owner-confinement-enforcement'
import { resolveBotFailoverProvider } from '../bot-provider-failover'
import type { ExecuteBotTurnInput } from './shared-group-bot-runner-types'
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

export type DesktopSharedGroupBotRunnerHandle = {
  onSignedIn: () => Promise<void>
  dispose: () => void
}

export async function executeFallbackBotTurn(
  input: ExecuteBotTurnInput,
  getSettings: () => Parameters<typeof resolveCommitMessageSettings>[0]
): Promise<{ replyText: string }> {
  assertConfinedBotAgentSupported('fallback', input.policy)
  input.callbacks.onStepEvent({ kind: 'phase', phase: 'working' })
  const resolved = resolveCommitMessageSettings(getSettings(), undefined, 'commitMessage')
  if (!resolved.ok) {
    throw new Error(resolved.error)
  }
  const prepared = await prepareLocalCommitMessageAgentEnv(resolved.params.agentId, undefined)
  if (!prepared.ok) {
    throw new Error(prepared.error)
  }
  const cwd = input.memoryScope?.scopeDir ?? join(tmpdir(), 'knotport-shared-bot-turns')
  await mkdir(cwd, { recursive: true })
  const outcome = await runGenerationRequest({
    params: resolved.params,
    prompt: input.prompt,
    target: {
      kind: 'local',
      cwd,
      laneId: randomUUID(),
      ...(prepared.env ? { env: prepared.env } : {})
    },
    operation: 'dictation-cleanup',
    spawnAgent: spawnSourceControlAgent
  })
  if (!outcome.success) {
    throw new Error(outcome.error)
  }
  return { replyText: outcome.rawOutput.trim() }
}

export function createDesktopSharedGroupBotRunner(deps: {
  chat: ChatService
  chatClient: ChatSyncClient
  withAuth: WithSyncAuth
  getDeviceId?: () => string | null
  listBots: () => readonly Bot[]
  resolveAccountName?: (accountId: AccountId) => string | null
  readSharedOwnerAbout?: (owner: AccountId, recipient: AccountId) => string | null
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
    getSessionBinding,
    setSessionBinding,
    readConversationContext: (conversationId, triggerMessageId, selfBotId) =>
      readDesktopConversationContext({
        chat: deps.chat,
        conversationId,
        triggerMessageId,
        selfBotId,
        resolveAccountName: deps.resolveAccountName
      }),
    resolveDirectOwnerIntroduction: createDesktopDirectOwnerIntroductionReader(
      deps.chat,
      isCurrent,
      deps.readSharedOwnerAbout
    ),
    resolveConversationScope: async ({ conversationId, conversationKind, scopeId, title }) => {
      const snapshot = deps.chat.snapshot()
      if (snapshot.status !== 'ready' || !isCurrent()) {
        return null
      }
      const scope = await ensureAccountConversationScope(snapshot.accountId, {
        kind: conversationKind === 'group' ? 'group' : 'people',
        scopeId: scopeId ?? conversationId,
        title
      })
      const existingMemory = await readConversationScopeMemory(scope.memoryFilePath)
      return {
        scopeDir: scope.scopeDir,
        memoryFilePath: scope.memoryFilePath,
        filesDir: scope.filesDir,
        existingMemory
      }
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
    resolveFailoverProvider: async ({ currentAgent, triedProviders, reason }) => {
      const runtime = deps.getRuntime?.() ?? null
      if (!runtime || !isCurrent()) {
        return null
      }
      return resolveBotFailoverProvider(runtime, {
        currentAgent,
        excludeAgents: triedProviders,
        forceSwitch: reason === 'reactive'
      })
    },
    stopSession: async (sessionId) => {
      const adapter = resolveRuntimeAdapter()
      if (adapter) {
        await adapter.stopSession(sessionId)
      }
    },
    ...(botItems ? { botItems } : {}),
    ...(delegations ? { delegations } : {}),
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
