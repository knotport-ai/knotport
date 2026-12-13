// Pure draft state and validation helpers for OpenAI Dots bot configuration.
import type { BotRemoteConfig } from '../../../../shared/bot-types'

export const DEFAULT_OPENAI_DOTS_MODEL = 'gpt-4.1'

export type OpenAiDotsKeyScope = 'shared' | 'bot'

export type OpenAiDotsDraft = {
  remoteAgentId: string
  model: string
  instructions: string
  apiBaseUrl: string
  attachKnotportMcp: boolean
  /** Key scope the user is editing in the credentials panel. */
  keyScope: OpenAiDotsKeyScope
  /** In-memory masked key input; never persisted to bot.json or localStorage. */
  pendingApiKey: string
}

export function initialOpenAiDotsDraft(
  remoteBot: BotRemoteConfig | undefined,
  signedInToCloud: boolean
): OpenAiDotsDraft {
  return {
    remoteAgentId: remoteBot?.remoteAgentId ?? '',
    model: remoteBot?.model ?? (remoteBot?.remoteAgentId ? '' : DEFAULT_OPENAI_DOTS_MODEL),
    instructions: remoteBot?.instructions ?? '',
    apiBaseUrl: remoteBot?.apiBaseUrl ?? '',
    attachKnotportMcp:
      remoteBot?.attachKnotportMcp !== undefined ? remoteBot.attachKnotportMcp : signedInToCloud,
    keyScope: remoteBot?.hasCustomApiKey ? 'bot' : 'shared',
    pendingApiKey: ''
  }
}

export function isValidOpenAiDotsBaseUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) {
    return true
  }
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

export function validateOpenAiDotsDraft(draft: OpenAiDotsDraft): {
  targetMissing: boolean
  invalidBaseUrl: boolean
} {
  const targetMissing = !draft.remoteAgentId.trim() && !draft.model.trim()
  const invalidBaseUrl = !isValidOpenAiDotsBaseUrl(draft.apiBaseUrl)
  return { targetMissing, invalidBaseUrl }
}

export function buildOpenAiDotsRemoteConfig(
  draft: OpenAiDotsDraft,
  hasCustomApiKey?: boolean
): BotRemoteConfig | null {
  const remoteAgentId = draft.remoteAgentId.trim() || undefined
  const model = draft.model.trim() || undefined
  if (!remoteAgentId && !model) {
    return null
  }
  const instructions = draft.instructions.trim() || undefined
  const apiBaseUrl = draft.apiBaseUrl.trim() || undefined
  if (apiBaseUrl && !isValidOpenAiDotsBaseUrl(apiBaseUrl)) {
    return null
  }
  return {
    provider: 'openai-dots',
    ...(remoteAgentId ? { remoteAgentId } : {}),
    ...(model ? { model } : {}),
    ...(instructions ? { instructions } : {}),
    ...(apiBaseUrl ? { apiBaseUrl } : {}),
    attachKnotportMcp: draft.attachKnotportMcp,
    ...(hasCustomApiKey ? { hasCustomApiKey: true } : {})
  }
}

export function openAiDotsDraftDirty(
  draft: OpenAiDotsDraft,
  baseline: BotRemoteConfig | undefined,
  signedInToCloud: boolean
): boolean {
  const initial = initialOpenAiDotsDraft(baseline, signedInToCloud)
  return (
    draft.remoteAgentId.trim() !== initial.remoteAgentId.trim() ||
    draft.model.trim() !== initial.model.trim() ||
    draft.instructions.trim() !== initial.instructions.trim() ||
    draft.apiBaseUrl.trim() !== initial.apiBaseUrl.trim() ||
    draft.attachKnotportMcp !== initial.attachKnotportMcp ||
    draft.pendingApiKey.trim().length > 0
  )
}
