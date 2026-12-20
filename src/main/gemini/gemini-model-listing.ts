import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { AgentSessionModelOption } from '../../shared/agent-session/options/model-catalog/agent-session-model-option'
import { labelFromModelId } from '../../shared/agent-session/options/model-catalog/model-id-label'

const listingSchema = lazyZodSchema(() => z.array(z.unknown()))
const modelSchema = lazyZodSchema(() =>
  z.object({
    modelId: z.string().trim().min(1).optional(),
    id: z.string().trim().min(1).optional(),
    name: z.string().trim().optional(),
    displayName: z.string().trim().optional(),
    description: z.string().trim().optional()
  })
)

/** Gemini CLI lists names and descriptions, while its ACP session owns any reasoning options. */
export function parseGeminiModelListing(stdout: string): AgentSessionModelOption[] {
  const rows = listingSchema.parse(JSON.parse(stdout))
  const models = new Map<string, AgentSessionModelOption>()
  for (const row of rows) {
    const model = modelSchema.safeParse(row).data
    const id = model?.modelId ?? model?.id
    if (!id || !model || models.has(id)) {
      continue
    }
    const label = model.displayName || model.name
    models.set(id, {
      id,
      label: label && label !== id ? label : labelFromModelId(id),
      ...(model.description ? { description: model.description } : {}),
      isDefault: false,
      efforts: [],
      effortsKnown: false
    })
  }
  return [...models.values()]
}
