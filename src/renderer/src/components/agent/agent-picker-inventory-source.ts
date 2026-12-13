import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import { useAppViewExternalStore } from '@/store/retained-views/app-state-view'
import {
  agentPickerEntriesFromRows,
  type AgentPickerEntry
} from '../../../../shared/agent-launch/picker/agent-launch-picker'
import {
  agentPickerChoiceSeeds,
  type AgentPickerDefaultSettings
} from '../../../../shared/agent-launch/picker/agent-launch-picker-defaults'
import { getAgentSessionOptionLaunchCatalog } from '../../../../shared/agent-session/options/agent-session-option-catalog'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { NewTabAgentMenuModel } from './launch-menu/new-tab-agent-menu-model'
import { agentPickerListsCliModels } from './agent-launch-picker-cli-model-catalog'
import type { WarmAgentPickerCatalogScope } from './agent-picker-warm-catalog-cache'

/**
 * Live picker entries for one (inventory key, open) generation. Catalog and seed reads land one
 * at a time for several seconds after the menu opens; holding them here instead of in the
 * owner's React state lets only the components that render entries re-render as they land.
 */
export type AgentPickerInventorySource = {
  getSnapshot: () => AgentPickerEntry[]
  subscribe: (listener: () => void) => () => void
}

type WritableAgentPickerInventorySource = AgentPickerInventorySource & {
  publish: (entries: readonly AgentPickerEntry[]) => void
}

export function createAgentPickerInventorySource(
  initial: AgentPickerEntry[]
): WritableAgentPickerInventorySource {
  let entries = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => entries,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    publish: (next) => {
      // Why: a read that changed nothing (e.g. an unavailable catalog) must not re-render the menu.
      if (next.length === entries.length && next.every((entry, i) => entry === entries[i])) {
        return
      }
      entries = [...next]
      for (const listener of listeners) {
        listener()
      }
    }
  }
}

export function useAgentPickerInventoryEntries(
  source: AgentPickerInventorySource
): AgentPickerEntry[] {
  return useAppViewExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot)
}

export type AgentPickerAcquisitionObserver = {
  publish: (entries: AgentPickerEntry[]) => void
  selected: () => TuiAgent | undefined
}
export type AgentPickerAcquisitionReads = {
  catalogContext?: () => string | null
  settings?: () => Promise<AgentPickerEntry[] | undefined>
  catalog: (
    entry: AgentPickerEntry,
    waitForListing: boolean,
    signal: AbortSignal,
    /** The host lists this agent's models again before answering. */
    relist?: boolean
  ) => Promise<AgentPickerEntry['catalog'] | undefined>
  refreshOnInvalidation?: (entry: AgentPickerEntry) => boolean
  subscribeInvalidation?: (listener: () => void) => () => void
  cacheScope?: (entry: AgentPickerEntry) => WarmAgentPickerCatalogScope | undefined
  initialCatalog?: (entry: AgentPickerEntry) => AgentPickerEntry['catalog'] | undefined
  support: (entry: AgentPickerEntry) => Promise<AgentPickerEntry['structured'] | undefined>
}

export function buildAgentPickerInventoryEntries(input: {
  model: NewTabAgentMenuModel
  defaults: AgentPickerDefaultSettings | null | undefined
  coherentCatalog: boolean
  target: RuntimeClientTarget | null
  cliDiscoveryRuntime: RuntimeGitContext | null
  registeredAgents: readonly { agent: string }[] | null | undefined
}): AgentPickerEntry[] {
  const { model, defaults, coherentCatalog, target, cliDiscoveryRuntime, registeredAgents } = input
  if (model.state !== 'settled') {
    return []
  }
  return agentPickerEntriesFromRows(
    model.rows,
    model.detection.detectedIds ?? [],
    (agent) => agentPickerChoiceSeeds(agent, defaults),
    getAgentLabel,
    model.defaultTuiAgent
  ).map((entry) => ({
    ...entry,
    coherentCatalog,
    ...((!target && !(cliDiscoveryRuntime && agentPickerListsCliModels(entry))) ||
    !entry.surfaces.length ||
    (registeredAgents &&
      !registeredAgents.some(({ agent }) => agent === entry.agent) &&
      !getAgentSessionOptionLaunchCatalog(entry.agent))
      ? { catalogRead: 'unsupported' as const }
      : {})
  }))
}
