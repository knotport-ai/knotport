// The private copilot's judges call the signed-in local model through one bounded, tool-free lane.
import {
  runLocalBotGeneration,
  type LocalBotGenerationDeps
} from '../../text-generation/local-bot-generation'

export type PrivateCopilotGenerationDeps = LocalBotGenerationDeps

/** The model's raw answer, or null when no signed-in model is available or the call failed.
 *  Throws only when `signal` is aborted. */
export async function runPrivateCopilotGeneration(input: {
  prompt: string
  signal: AbortSignal
  preferredBotId?: string | null
  deps: PrivateCopilotGenerationDeps
}): Promise<string | null> {
  const result = await runLocalBotGeneration({ ...input, operation: 'dictation-cleanup' })
  return result.status === 'ok' ? result.text : null
}
