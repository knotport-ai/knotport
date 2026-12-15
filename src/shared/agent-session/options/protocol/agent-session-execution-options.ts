import { lazyZodSchema } from '../../../schema/lazy-zod-schema'
import * as z from 'zod'

/** Freeze choices on acceptance; permission stays a launch setting. Strip unknown keys from free-form send/saved options. */
export const AgentSessionExecutionOptionsSchema = lazyZodSchema(() =>
  z.object({
    model: z.string().min(1).max(256).optional(),
    effort: z.string().min(1).max(64).optional(),
    personality: z.string().min(1).max(64).optional(),
    fastMode: z.enum(['true', 'false']).optional(),
    serviceTier: z.string().min(1).max(64).optional(),
    interactionMode: z.enum(['default', 'plan']).optional()
  })
)

export type AgentSessionExecutionOptions = z.infer<typeof AgentSessionExecutionOptionsSchema>

/** The one read of a message's `options` record, from a send or a saved row. */
export function readAgentSessionExecutionOptions(
  value: unknown
): AgentSessionExecutionOptions | null {
  const parsed = AgentSessionExecutionOptionsSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** The `options` record a send and a saved row carry for these choices. */
export function agentSessionExecutionOptionsRecord(
  options: AgentSessionExecutionOptions
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(options).filter((entry): entry is [string, string] => entry[1] !== undefined)
  )
}

/** Exact picker domain; personality remains host-captured. */
export const AgentSessionSelectionSchema = lazyZodSchema(() =>
  AgentSessionExecutionOptionsSchema.omit({
    personality: true
  }).strict()
)

/** Host-owned journal metadata. Older readers ignore it and have no queued effort to replay. */
export type StoredAgentSessionExecutionOptions = AgentSessionExecutionOptions & {
  codexEffortChoice?: string
}

export function readCodexSubmissionChoice(value: unknown):
  | {
      scope: string
      model: string
      effort: string
    }
  | undefined {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('codexEffortChoice' in value) ||
    typeof value.codexEffortChoice !== 'string' ||
    value.codexEffortChoice.length > 2500 ||
    !('model' in value) ||
    ('effort' in value && value.effort !== undefined)
  ) {
    return undefined
  }
  try {
    const saved: unknown = JSON.parse(value.codexEffortChoice)
    if (!Array.isArray(saved) || saved.length !== 3) {
      return undefined
    }
    const [scope, model, effort] = saved
    return typeof scope === 'string' &&
      /^[a-f0-9]{64}$/.test(scope) &&
      typeof model === 'string' &&
      model === value.model &&
      typeof effort === 'string' &&
      effort.length > 0 &&
      effort.length <= 64
      ? { scope, model, effort }
      : undefined
  } catch {
    return undefined
  }
}

export function readStoredAgentSessionExecutionOptions(
  value: unknown
): StoredAgentSessionExecutionOptions | null {
  const options = readAgentSessionExecutionOptions(value)
  const saved = readCodexSubmissionChoice(value)
  return options && saved
    ? { ...options, codexEffortChoice: JSON.stringify([saved.scope, saved.model, saved.effort]) }
    : options
}
