import type { AgentSessionModelCatalogResult } from '../../../../shared/agent-session/agent-session-wire'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import {
  agentPickerListsCliModels,
  readAgentPickerCliModelCatalog
} from './agent-launch-picker-cli-model-catalog'
import { structuredAgentSessionHostSupports } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-support'
import { AGENT_SESSION_MODEL_CATALOG_RELIST_RUNTIME_CAPABILITY } from '../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'
import {
  readModelMenuCatalog,
  type ModelMenuReadScope
} from '@/runtime/native-chat/model-catalogs/model-menu-catalog-read'
import {
  modelMenuRequestContext,
  subscribeModelMenuInvalidation
} from '@/runtime/native-chat/model-catalogs/model-menu-invalidation'
import {
  readHostModelCatalogSnapshot,
  recordHostModelCatalogSnapshot
} from '@/runtime/native-chat/model-catalogs/host-model-catalog-snapshots'
import { parseStructuredLaunchSeedOptions } from '../../../../shared/native-chat/input/session-options/native-chat-session-option-defaults'
import { isAgentChatPermissionChoice } from '../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'

export function agentPickerModelCatalogReads(
  input: Omit<ModelMenuReadScope, 'agent' | 'target'> & {
    target: RuntimeClientTarget | null
    cliDiscoveryRuntime?: RuntimeGitContext | null
  }
) {
  const { target, cliDiscoveryRuntime } = input
  return {
    catalogContext: () => target && modelMenuRequestContext(target),
    catalog: async (
      entry: AgentPickerEntry,
      waitForListing: boolean,
      signal: AbortSignal,
      relist = false
    ) => {
      if (cliDiscoveryRuntime && agentPickerListsCliModels(entry)) {
        return readAgentPickerCliModelCatalog(entry.agent, cliDiscoveryRuntime)
      }
      if (!target) {
        return undefined
      }
      const context = modelMenuRequestContext(target)
      const canRelist =
        relist &&
        (entry.agent === 'antigravity' || entry.agent === 'codex' || entry.agent === 'claude') &&
        (await structuredAgentSessionHostSupports(
          target,
          AGENT_SESSION_MODEL_CATALOG_RELIST_RUNTIME_CAPABILITY
        ))
      if (signal.aborted || context !== modelMenuRequestContext(target)) {
        return undefined
      }
      const scope = { ...input, target, agent: entry.agent }
      const catalog = await (entry.agent === 'antigravity'
        ? callStructuredAgentSession<AgentSessionModelCatalogResult>(
            target,
            'agentSession.modelCatalog',
            {
              agent: scope.agent,
              ...(scope.worktree ? { worktree: scope.worktree } : {}),
              ...(waitForListing ? { waitForListing } : {}),
              ...(canRelist ? { relist: true } : {})
            }
          )
        : readModelMenuCatalog(scope, waitForListing, signal, canRelist))
      if (
        !signal.aborted &&
        context === modelMenuRequestContext(target) &&
        catalog &&
        !catalog.listingInProgress &&
        (catalog.unavailable || (catalog.origin !== 'unknown' && catalog.verified))
      ) {
        recordHostModelCatalogSnapshot(target, entry.agent, input.worktree ?? null, catalog)
      }
      return catalog
    },
    refreshOnInvalidation: (entry: Pick<AgentPickerEntry, 'agent'>) =>
      !!target &&
      !(cliDiscoveryRuntime && agentPickerListsCliModels(entry)) &&
      entry.agent !== 'antigravity',
    subscribeInvalidation: target
      ? (listener: () => void) => subscribeModelMenuInvalidation(target, listener)
      : undefined,
    cacheScope: (entry: AgentPickerEntry) => {
      if (cliDiscoveryRuntime && agentPickerListsCliModels(entry)) {
        return { exact: JSON.stringify(['cli', cliDiscoveryRuntime.worktreePath, entry.agent]) }
      }
      if (!target) {
        return undefined
      }
      const context = modelMenuRequestContext(target)
      return {
        exact: JSON.stringify(['worktree', target, input.worktree ?? '', context, entry.agent]),
        host: JSON.stringify(['host', target, context, entry.agent]),
        keepStale: entry.agent === 'codex'
      }
    },
    initialCatalog: (entry: AgentPickerEntry) =>
      !target || (cliDiscoveryRuntime && agentPickerListsCliModels(entry))
        ? undefined
        : readHostModelCatalogSnapshot(target, entry.agent, {
            newLaunch: true,
            worktree: input.worktree,
            seedsModel: true
          })
  }
}

export async function readAgentPickerLaunchSupport(
  target: RuntimeClientTarget | null,
  selector: string | undefined,
  agent: AgentPickerEntry['agent']
): Promise<AgentPickerEntry['structured'] | undefined> {
  if (!selector || !target) {
    return undefined
  }
  const support = await callStructuredAgentSession<{ seedOptions?: Record<string, string> }>(
    target,
    'agentSession.createSupport',
    { worktree: selector, agent }
  )
  const parsed = parseStructuredLaunchSeedOptions(support?.seedOptions)
  if (!parsed) {
    return undefined
  }
  const { model, permissionMode, ...options } = parsed
  return {
    ...(model ? { model } : {}),
    options,
    ...(isAgentChatPermissionChoice(permissionMode) ? { permissionMode } : {})
  }
}
