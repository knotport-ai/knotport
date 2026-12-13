import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'
import type {
  AgentPickerAcquisitionObserver,
  AgentPickerAcquisitionReads
} from './agent-picker-inventory-source'
import { AgentPickerAcquisition } from './agent-picker-acquisition-owner'

/** Pending local IPC outlives observers; matching menus must retain its physical owner. */
const pending = new Map<string, AgentPickerAcquisition>()

export function observeAgentPickerAcquisition(
  key: string,
  entries: AgentPickerEntry[],
  reads: AgentPickerAcquisitionReads,
  observer: AgentPickerAcquisitionObserver
) {
  const resource: AgentPickerAcquisition =
    pending.get(key) ??
    new AgentPickerAcquisition(key, entries, reads, () => {
      if (pending.get(key) === resource) {
        pending.delete(key)
      }
    })
  pending.set(key, resource)
  return resource.observe(observer)
}

export function retryAgentPickerCatalog(key: string, agent: string, relist = false) {
  pending.get(key)?.retry(agent, relist)
}

export function prioritizeAgentPickerAcquisition(key: string) {
  pending.get(key)?.prioritize()
}

export function currentAgentPickerAcquisition(key: string) {
  return pending.get(key)?.currentEntries()
}

export function agentPickerAcquisitionDiagnostics() {
  return [...pending.values()].map((resource) => ({ key: resource.key, ...resource.diagnostics() }))
}
