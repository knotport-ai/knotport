import type { AgentModelCatalogProgress } from '../../native-chat/agent-model-catalog/agent-model-catalog-discovery'
import type { readSessionModels } from './acp-listing-session-models'
type SessionArgs = Parameters<typeof readSessionModels>
export function listingProgress(
  publish?: AgentModelCatalogProgress
): [SessionArgs[8], SessionArgs[9]] {
  return [
    (result) =>
      publish?.(
        {
          ...result,
          models: [...result.models],
          attemptedModels: [...result.attemptedModels],
          origin: 'probe',
          complete: false
        },
        true
      ),
    publish?.defer && publish.demanded
      ? {
          defer: (read, known) =>
            publish.defer?.(() => ({ ...read(), origin: 'probe', complete: false }), known),
          demanded: publish.demanded
        }
      : undefined
  ]
}
