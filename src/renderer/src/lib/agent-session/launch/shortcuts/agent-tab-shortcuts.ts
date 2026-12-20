import { readHostModelCatalogSnapshot } from '@/runtime/native-chat/model-catalogs/host-model-catalog-snapshots'
import { resolveChatProgramContext, agentChoiceOpensAsChat } from '../inventory/host-chat-program'
import { isBotAgent } from '../../../../../../shared/bot-types'
import { availableDefaultAgent } from '../../../../../../shared/bots/provider-failover'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { resolveAgentLaunchOwner } from '../routing/agent-launch-route-input'
import { acquireAgentLaunchChoices } from '../inventory/host-chat-program-acquisition'
import { agentTabActionId } from '../../../../../../shared/keybindings/definitions'
import type {
  AgentTabActionId,
  KeybindingOverrides
} from '../../../../../../shared/keybindings/types'
import { ALL_TUI_AGENTS } from '../../../../../../shared/agent-launch/catalog/tui-agent-display-names'
import {
  isTuiAgentEnabled,
  normalizeDisabledTuiAgents,
  pickTuiAgent
} from '../../../../../../shared/agent-launch/catalog/tui-agent-selection'
import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import type { AppState } from '@/store/types'
import { loadDetectedAgentsForWorktree } from '@/lib/agent-session/launch/inventory/agent-detection-target-inventory'
import {
  type AgentLaunchRouteStore,
  type ProspectiveWorkspace,
  worktreeLaunchWorkspace
} from '@/lib/agent-session/launch/routing/agent-launch-route-input'
import { agentChoiceMayOpenAsChat } from '@/lib/agent-session/launch/inventory/host-chat-program'
import {
  ensureAgentLaunchPreferences,
  readAgentLaunchPreferencesForWorktree
} from '@/runtime/agent-launch-settings/use-host-agent-launch-preferences'

export type BoundAgentTabAction = {
  agent: TuiAgent
  actionId: AgentTabActionId
}

/** Offer user-bound per-agent chords only for enabled agents; these actions have no default bindings, and disabled agents leave old bindings inert. */
export function listBoundAgentTabActions(
  keybindings: KeybindingOverrides | undefined,
  disabledTuiAgents: readonly TuiAgent[] | null | undefined
): BoundAgentTabAction[] {
  if (!keybindings) {
    return []
  }
  const disabled = new Set(normalizeDisabledTuiAgents(disabledTuiAgents))
  const bound: BoundAgentTabAction[] = []
  for (const agent of ALL_TUI_AGENTS) {
    if (disabled.has(agent)) {
      continue
    }
    const actionId = agentTabActionId(agent)
    if ((keybindings[actionId] ?? []).length > 0) {
      bound.push({ agent, actionId })
    }
  }
  return bound
}

/** Use the enabled/detected or chat-capable default, then auto-pick; blank applies only to workspace creation, so explicit agent chords still launch. */
export function resolveDefaultAgentForNewTab(args: {
  defaultTuiAgent: TuiAgent | 'blank' | null | undefined
  detectedAgentIds: readonly TuiAgent[] | null | undefined
  disabledTuiAgents: readonly TuiAgent[] | null | undefined
  chatIn?: { store: AgentLaunchRouteStore; worktreeId: string }
}): TuiAgent | null {
  const { chatIn } = args
  return resolveDefaultAgentForWorkspace({
    ...args,
    defaultTuiAgent: args.defaultTuiAgent === 'blank' ? null : args.defaultTuiAgent,
    chatIn: chatIn && { store: chatIn.store, workspace: worktreeLaunchWorkspace(chatIn.worktreeId) }
  })
}

/** Workspace creation honors blank; a usable preferred chat need not have a detected CLI. */
export function resolveDefaultAgentForWorkspace(args: {
  defaultTuiAgent: TuiAgent | 'blank' | null | undefined
  detectedAgentIds: readonly TuiAgent[] | null | undefined
  disabledTuiAgents: readonly TuiAgent[] | null | undefined
  chatIn?: { store: AgentLaunchRouteStore; workspace: ProspectiveWorkspace }
}): TuiAgent | null {
  if (args.defaultTuiAgent === 'blank') {
    return null
  }
  const { chatIn } = args
  const chosenUsable = (agent: TuiAgent): boolean =>
    !!chatIn &&
    agentChoiceMayOpenAsChat(chatIn.store, agent, chatIn.workspace, args.detectedAgentIds ?? null)
  const preferred = pickTuiAgent(
    args.defaultTuiAgent,
    args.detectedAgentIds ?? [],
    args.disabledTuiAgents,
    chosenUsable
  )
  return chatIn
    ? availableWorkspaceAgent(
        preferred,
        chatIn.store,
        chatIn.workspace,
        args.detectedAgentIds,
        args.disabledTuiAgents
      )
    : preferred
}

export function availableWorkspaceAgent(
  preferred: TuiAgent | null,
  store: AgentLaunchRouteStore & Partial<Pick<AppState, 'rateLimits'>>,
  workspace: ProspectiveWorkspace,
  detected: readonly TuiAgent[] | null | undefined,
  disabled: readonly TuiAgent[] | null | undefined
): TuiAgent | null {
  const withAccount = preferSignedInChatAgent(preferred, store, workspace, detected, disabled)
  if (
    !withAccount ||
    !isBotAgent(withAccount) ||
    !store.rateLimits ||
    !detected ||
    resolveAgentLaunchOwner(store, workspace).executionHostId !== LOCAL_EXECUTION_HOST_ID
  ) {
    return withAccount
  }
  const ready = detected.filter(isBotAgent).filter((agent) => isTuiAgentEnabled(agent, disabled))
  return (
    availableDefaultAgent(
      withAccount,
      ready,
      store.rateLimits,
      !store.settings ||
        !('autoSwitchProviderOnLimit' in store.settings) ||
        store.settings.autoSwitchProviderOnLimit !== false
    ) ?? withAccount
  )
}

function preferSignedInChatAgent(
  preferred: TuiAgent | null,
  store: AgentLaunchRouteStore,
  workspace: ProspectiveWorkspace,
  detected: readonly TuiAgent[] | null | undefined,
  disabled: readonly TuiAgent[] | null | undefined
): TuiAgent | null {
  if (!detected || (preferred && !agentChoiceOpensAsChat(store, preferred, workspace, detected))) {
    return preferred
  }
  const { target } = resolveChatProgramContext(store, workspace)
  if (!target) {
    return preferred
  }
  const verified = (agent: TuiAgent): boolean => {
    const catalog = readHostModelCatalogSnapshot(target, agent, {
      newLaunch: true,
      worktree: workspace.worktreeId ? `id:${workspace.worktreeId}` : undefined,
      seedsModel: true
    })
    return catalog?.origin !== 'unknown' && catalog?.verified === true && !catalog.unavailable
  }
  if (preferred && verified(preferred)) {
    return preferred
  }
  return (
    detected.find(
      (agent) =>
        isTuiAgentEnabled(agent, disabled) &&
        verified(agent) &&
        agentChoiceOpensAsChat(store, agent, workspace, detected)
    ) ?? preferred
  )
}

export async function resolveDefaultAgentForWorktreeNewTab(
  getState: () => AppState,
  worktreeId: string
): Promise<TuiAgent | null> {
  const workspace = worktreeLaunchWorkspace(worktreeId)
  const [{ detected: detectedAgentIds }, preferences] = await Promise.all([
    acquireAgentLaunchChoices(workspace, () =>
      loadDetectedAgentsForWorktree(getState(), worktreeId)
    ),
    ensureAgentLaunchPreferences(getState(), workspace).catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return readAgentLaunchPreferencesForWorktree(getState(), worktreeId)
      }
      throw error
    })
  ])
  return resolveDefaultAgentForNewTab({
    ...preferences,
    detectedAgentIds,
    chatIn: { store: getState(), worktreeId }
  })
}

/** Workspace completion honors Blank and resolves against the captured workspace copy. */
export async function resolveDefaultAgentForWorktree(
  getState: () => AppState,
  worktreeId: string
): Promise<TuiAgent | null> {
  const workspace = worktreeLaunchWorkspace(worktreeId)
  const [{ detected: detectedAgentIds }, preferences] = await Promise.all([
    acquireAgentLaunchChoices(
      workspace,
      () => loadDetectedAgentsForWorktree(getState(), worktreeId),
      undefined,
      false,
      getState
    ),
    ensureAgentLaunchPreferences(getState(), workspace)
  ])
  return resolveDefaultAgentForWorkspace({
    ...preferences,
    detectedAgentIds,
    chatIn: { store: getState(), workspace }
  })
}
