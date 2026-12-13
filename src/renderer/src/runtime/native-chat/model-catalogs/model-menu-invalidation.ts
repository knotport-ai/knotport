import { useAppStore } from '@/store/index'
import { readRuntimeHostStatusEntry } from '@/store/slices/runtime-status/views/runtime-status-owner'
import { HOST_MODEL_CATALOG_ACCOUNT_SETTINGS } from '../../../../../shared/agent-session/options/model-catalog/host-model-catalog-snapshot-rules'
import { structuralValuesEqual } from '../../../../../shared/collections/structural-value-equality'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { lastVerifiedRuntimeStatus } from '../../../../../shared/remote-runtime/host-status/runtime-host-status'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { subscribeRuntimeHostContactRegained } from '../../hosts/connections/runtime-host-contact-regained'
import {
  readLocalRuntimeCapabilitiesOrUnknown,
  subscribeLocalRuntimeCapabilitiesKnown
} from '../../hosts/capabilities/local-runtime-capabilities'
import {
  readHostStructuredAgentsForRuntime,
  subscribeHostStructuredAgents
} from '../agent-catalogs/host-structured-agents'
import {
  hostModelCatalogGeneration,
  subscribeHostModelCatalogForgotten
} from './host-model-catalog-snapshots'

export { modelMenuRequestContext } from './host-model-catalog-snapshots'

/** Events only; subscriptions live with committed consumers or outstanding requests. */
export function subscribeModelMenuInvalidation(
  target: RuntimeClientTarget,
  invalidate: () => void
) {
  const registered = () =>
    readHostStructuredAgentsForRuntime(
      target.kind === 'local'
        ? LOCAL_EXECUTION_HOST_ID
        : toRuntimeExecutionHostId(target.environmentId),
      target.kind === 'local'
        ? null
        : lastVerifiedRuntimeStatus(readRuntimeHostStatusEntry(target.environmentId))?.runtimeId
    )
  let agents = registered()
  const stopAgents = subscribeHostStructuredAgents(() => {
    const next = registered()
    if (next !== agents) {
      agents = next
      invalidate()
    }
  })
  let capabilities = readLocalRuntimeCapabilitiesOrUnknown()
  const stopHost =
    target.kind === 'local'
      ? subscribeLocalRuntimeCapabilitiesKnown((next) => {
          if (!structuralValuesEqual(next, capabilities)) {
            capabilities = next
            invalidate()
          }
        })
      : subscribeRuntimeHostContactRegained(target.environmentId, invalidate)
  let settings = useAppStore.getState().settings
  let generation = hostModelCatalogGeneration(target)
  const stopCatalog = subscribeHostModelCatalogForgotten(() => {
    const next = hostModelCatalogGeneration(target)
    if (next !== generation) {
      generation = next
      invalidate()
    }
  })
  const stopStore = useAppStore.subscribe((state) => {
    const previous = settings
    settings = state.settings
    if (
      target.kind === 'local' &&
      HOST_MODEL_CATALOG_ACCOUNT_SETTINGS.some(
        (key) => !structuralValuesEqual(state.settings?.[key], previous?.[key])
      )
    ) {
      invalidate()
    }
  })
  return () => {
    stopAgents()
    stopHost()
    stopStore()
    stopCatalog()
  }
}
