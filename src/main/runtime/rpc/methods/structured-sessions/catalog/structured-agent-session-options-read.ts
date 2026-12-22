import {
  idleSwitchCallerAllowed,
  idleSwitchPersonalChat,
  isOwnerBotHome
} from '../conversation/structured-agent-session-idle-switch-admission'
import {
  AGENT_SESSION_COHERENT_MODEL_CATALOG_CAPABILITY,
  AGENT_SESSION_MODEL_CATALOG_PROGRESS_CAPABILITY
} from '../../../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
// options reads at-rest records/catalogs or the live provider; modelCatalog reads stored/start-published facts without waiting on attach.
// Older hosts return method_not_found (mobile may see forbidden); clients retain static seeds.

import { foregroundOwnerDiscoveryFor } from './foreground-owner-discovery-admission'
import { defineMethod } from '../../../core'
import { SHARE_BY_SESSION } from '../../../../../../shared/bots/bot-share-rpc-methods'
import { AGENT_MODEL_CATALOG_COMPLETION_WAIT_MS } from '../../../../../../shared/agent-session/options/model-catalog/agent-model-catalog-request-timeout'
import { waitForPromiseWithSignal } from '../../../../../../shared/concurrency/abort-signal-reason'
import { withTimeout } from '../../../../../../shared/concurrency/promise-timeout-fallback'
import { isFloatingWorkspaceSelector } from '../../../../../../shared/workspace/identity/floating-workspace-worktree'
import { AGENT_MODEL_CATALOG_PICKER_WAIT_MS } from '../../../../../native-chat/agent-model-catalog/agent-model-catalog-listing-waiters'
import {
  requireInstalledStructuredHost,
  requireStructuredAgentAudience
} from '../creation/structured-agent-session-gate'
import {
  ForegroundCommandsParams,
  HandoffStatusParams,
  ModelCatalogParams,
  OptionsParams
} from '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-params'
import '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-continue-params'
import '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-rename-params'
import '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-queued-edit-params'
import { ContinuationContextParams } from '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-identifiers'
import { agentSessionPinnedLaunchDirectory } from '../../../../agent-session/records/agent-session-record-launch-directory'
import {
  clientRequestsCommands,
  clientReadsOptionsWithoutModel
} from '../structured-agent-session-policy'
import type { AgentSessionModelCatalogResult } from '../../../../../../shared/agent-session/agent-session-wire'
import { structuredAgentSessionOptionModels } from '../../../../../native-chat/agent-session-wire/options/structured-agent-session-option-models'
import { finishedListingIds } from '../../../../../../shared/agent-session/options/model-catalog/structured-agent-session-listing-verified-ids'

export const STRUCTURED_AGENT_SESSION_OPTIONS_READ_METHODS = [
  defineMethod({
    name: 'agentSession.continuationContext',
    permission: 'workspace',
    share: 'not-shared',
    params: ContinuationContextParams,
    handler: async (params, ctx) =>
      (await requireInstalledStructuredHost(ctx, params.sessionId)).continuationContext(params)
  }),
  defineMethod({
    name: 'agentSession.handoffStatus',
    permission: 'workspace',
    share: 'not-shared',
    params: HandoffStatusParams,
    handler: async (params, ctx) =>
      (await requireInstalledStructuredHost(ctx, params.sessionId)).handoffStatus(params.sessionId)
  }),
  defineMethod({
    name: 'agentSession.commands',
    permission: 'workspace',
    share: 'not-shared',
    params: ForegroundCommandsParams,
    handler: async (params, ctx) => {
      const host = await requireInstalledStructuredHost(ctx, params.sessionId)
      const explicit = clientRequestsCommands(ctx)
      const foreground =
        explicit && params.foregroundDiscovery
          ? await foregroundOwnerDiscoveryFor(ctx, host, params.sessionId, undefined, 'commands')
          : undefined
      if (foreground) {
        try {
          const { adapter, store } = host.deps
          const record = store.getRecord(params.sessionId)
          if (record && foreground.current()) {
            const live = adapter.readCommands?.(params.sessionId)
            if (live !== undefined) {
              return { commands: live, commandsPending: false }
            }
            const commands = await adapter.atRestCommands?.foreground?.(record, foreground)
            if (foreground.current() && commands !== undefined) {
              return { commands, commandsPending: false, foregroundOnly: true as const }
            }
          }
          if (!foreground.current()) {
            return { commandsPending: false }
          }
        } finally {
          foreground.close()
        }
      }
      ctx.signal?.throwIfAborted()
      return host.readCommands(params.sessionId, explicit)
    }
  }),
  defineMethod({
    name: 'agentSession.options',
    permission: 'workspace',
    share: SHARE_BY_SESSION,
    params: OptionsParams,
    handler: async (params, ctx) => {
      const readsWithoutModel = clientReadsOptionsWithoutModel(ctx)
      const host = await requireInstalledStructuredHost(ctx, params.sessionId)
      const options = await host.readOptions(params.sessionId, { readsWithoutModel })
      const conversation = host.deps.store.getConversation(params.sessionId)
      const result = {
        ...options,
        ...(conversation ? { agent: conversation.provider } : {}),
        sessionNeverStarted: conversation?.neverStarted,
        ...(conversation &&
        idleSwitchCallerAllowed(ctx) &&
        idleSwitchPersonalChat(ctx.runtime, conversation)
          ? {
              canSwitchIdlePersonalChat: true as const,
              ...(isOwnerBotHome(ctx.runtime, params.sessionId)
                ? { canStageBusySwitch: true as const }
                : {}),
              ...(conversation.committedProviderSwitches?.length
                ? { hasSwitchedAgent: true as const }
                : {})
            }
          : {})
      }
      if (result.current.model === undefined && !readsWithoutModel) {
        return {
          ...result,
          current: { ...result.current, model: '' },
          models: [
            { id: '', label: 'Model not reported', isDefault: false, efforts: [] },
            ...result.models.filter((model) => model.id !== '')
          ]
        }
      }
      return result
    }
  }),
  defineMethod({
    name: 'agentSession.modelCatalog',
    permission: 'workspace',
    share: SHARE_BY_SESSION,
    params: ModelCatalogParams,
    // Session reads may build the host; session-less terminal reads must not open unused structured journals.
    handler: async ({ worktree, waitForCompletion, foregroundDiscovery, ...params }, ctx) => {
      requireStructuredAgentAudience(ctx, params.agent)
      const transportSignal =
        waitForCompletion && params.agent === 'codex' && params.waitForListing && !params.savedOnly
          ? ctx.signal
          : undefined
      transportSignal?.throwIfAborted()
      const host =
        params.sessionId === undefined
          ? null
          : await requireInstalledStructuredHost(ctx, params.sessionId)
      const record =
        params.sessionId === undefined ? null : host?.deps.store.getConversation(params.sessionId)
      const coherent =
        ctx.clientKind === undefined ||
        ctx.clientCapabilities?.includes(AGENT_SESSION_COHERENT_MODEL_CATALOG_CAPABILITY) === true
      const scope = coherent ? {} : { legacy: true }
      const read = async (): Promise<AgentSessionModelCatalogResult> => {
        const catalog = host
          ? host.deps.modelCatalog
          : await ctx.runtime.structuredAgentModelCatalog()
        if (!catalog) {
          return { origin: 'unknown' }
        }
        // A floating chat runs in the folder it was created in, not the floating setting's current one.
        const launchDirectory = record ? agentSessionPinnedLaunchDirectory(record) : undefined
        const waits = !params.savedOnly && params.waitForListing === true
        const deadline =
          Date.now() +
          (transportSignal
            ? AGENT_MODEL_CATALOG_COMPLETION_WAIT_MS
            : AGENT_MODEL_CATALOG_PICKER_WAIT_MS)
        // Only a floating folder touches the filesystem; a read that doesn't wait never waits on it.
        const resolving =
          launchDirectory || worktree === undefined
            ? undefined
            : ctx.runtime.resolveStructuredAgentCatalogWorkspacePath(worktree)
        const later = !waits && isFloatingWorkspaceSelector(worktree)
        const request = {
          ...params,
          ...scope,
          progress:
            !transportSignal &&
            (ctx.clientKind === undefined ||
              ctx.clientCapabilities?.includes(AGENT_SESSION_MODEL_CATALOG_PROGRESS_CAPABILITY) ===
                true),
          ...(transportSignal
            ? { waitForCompletion: true as const, transportSignal, deadline }
            : {}),
          ...(waits && resolving ? { deadline } : {}),
          ...(launchDirectory
            ? { workspacePath: launchDirectory }
            : !resolving
              ? {}
              : {
                  // Past the read's own budget, a stalled mount reads as a workspace this host
                  // can't inspect: no default and no exact listing.
                  workspacePath: later
                    ? null
                    : await waitForPromiseWithSignal(
                        withTimeout(resolving, Math.max(0, deadline - Date.now()), null),
                        transportSignal
                      )
                })
        }
        transportSignal?.throwIfAborted()
        const follows = later && resolving && !params.savedOnly
        if (follows) {
          // The listing for the folder it resolves to starts once it does, inside this read's own
          // budget and retirement; the answer says so, so the picker follows with a waiting read.
          const operation = catalog.captureRead({ ...request, deadline })
          void withTimeout(resolving, Math.max(0, deadline - Date.now()), null).then(
            (workspacePath) => {
              if (workspacePath && operation.current()) {
                void catalog.demand({ ...request, workspacePath, deadline, operation })
              }
            }
          )
        }
        // A floating read lists the folder it resolves to (above), never the unresolved one.
        if (!waits && !host && !params.savedOnly && !follows) {
          void catalog.demand(request)
        }
        const foreground =
          foregroundDiscovery &&
          host &&
          params.sessionId &&
          waits &&
          params.relist &&
          worktree === undefined
            ? await foregroundOwnerDiscoveryFor(ctx, host, params.sessionId, params.agent, 'models')
            : undefined
        if (foreground && host) {
          try {
            return await host.readModelCatalog({ ...request, foregroundDiscovery: foreground })
          } finally {
            foreground.close()
          }
        }
        ctx.signal?.throwIfAborted()
        const result = host ? await host.readModelCatalog(request) : await catalog.read(request)
        return follows ? { ...result, listingInProgress: true } : result
      }
      const listing = await read()
      const own = record?.provider === params.agent ? record : null
      // Preserve a reopened chat's own model even if unlisted; new-chat reads instead seed the next picker.
      return !coherent &&
        own &&
        worktree === undefined &&
        finishedListingIds(listing) &&
        listing.origin !== 'unknown'
        ? {
            ...listing,
            models: structuredAgentSessionOptionModels(
              params.agent,
              listing.models,
              own.options?.model,
              (row) => row
            )
          }
        : listing
    }
  })
]
