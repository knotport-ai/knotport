// What a model can do natively, as live listings and the refreshable capability feed report it.
// Classification reads capabilities, never model names or version numbers: a model released after
// this build is classified as soon as a listing or the feed describes it.

import type { HarnessProfile } from './harness-profile'

export const HARNESS_MODEL_TIERS = ['frontier', 'standard', 'compact'] as const
export type HarnessModelTier = (typeof HARNESS_MODEL_TIERS)[number]

export const HARNESS_REQUIRED_CAPABILITY_KEYS = [
  'effortParameter',
  'extendedThinking',
  'interleavedThinking'
] as const
export type HarnessRequiredCapabilityKey = (typeof HARNESS_REQUIRED_CAPABILITY_KEYS)[number]

/** Each field is evidence when present; an absent field is unknown, never false. */
export type HarnessModelCapabilities = {
  /** The provider accepts a reasoning effort parameter for this model. */
  effortParameter?: boolean
  /** The model reasons at length before answering (extended thinking). */
  extendedThinking?: boolean
  /** The model reasons between tool calls within one turn (interleaved thinking). */
  interleavedThinking?: boolean
  contextWindowTokens?: number
  tier?: HarnessModelTier
}

export type HarnessCapabilityRules = {
  /** Effort levels whose presence on a model's live effort menu shows native extended thinking. */
  thinkingEffortLevels: string[]
  /** A known context window below this keeps a model guided. */
  minContextWindowTokens: number
  /** Every capability a model must show to run frontier-native. */
  requiredCapabilities: HarnessRequiredCapabilityKey[]
}

export const DEFAULT_HARNESS_CAPABILITY_RULES: HarnessCapabilityRules = {
  thinkingEffortLevels: ['high', 'xhigh', 'max'],
  minContextWindowTokens: 200_000,
  requiredCapabilities: ['effortParameter', 'extendedThinking']
}

/** The fields of a live provider listing row the classifier reads (`AgentSessionModelOption`). */
export type HarnessLiveCatalogModel = {
  id: string
  /** The model an alias row runs, so a chat pinned to either name finds its row. */
  resolvedModel?: string | null
  label?: string
  isDefault?: boolean
  efforts?: readonly { value: string }[]
  /** False when the listing could not observe this model's effort menu. */
  effortsKnown?: false
}

/** One live provider listing, as the host's model catalog served it. */
export type HarnessLiveModelCatalog = {
  agent: string
  origin: 'live-session' | 'probe'
  /** Epoch milliseconds the provider produced the listing. */
  fetchedAt: number
  models: readonly HarnessLiveCatalogModel[]
}

/** What a live listing row proves about a model. An unobserved effort menu proves nothing. */
export function liveModelCapabilities(
  model: HarnessLiveCatalogModel,
  rules: HarnessCapabilityRules
): HarnessModelCapabilities {
  if (model.effortsKnown === false || model.efforts === undefined) {
    return {}
  }
  const thinkingLevels = new Set(rules.thinkingEffortLevels.map((level) => level.toLowerCase()))
  const efforts = model.efforts.map((choice) => choice.value.trim().toLowerCase())
  return {
    effortParameter: efforts.length > 0,
    extendedThinking: efforts.some((level) => thinkingLevels.has(level))
  }
}

/** Feed facts are curated, so they replace what a listing row only implies. */
export function mergeHarnessModelCapabilities(
  inferred: HarnessModelCapabilities,
  curated: HarnessModelCapabilities | undefined
): HarnessModelCapabilities {
  if (!curated) {
    return inferred
  }
  const merged: HarnessModelCapabilities = { ...inferred }
  for (const [key, value] of Object.entries(curated)) {
    if (value !== undefined) {
      Object.assign(merged, { [key]: value })
    }
  }
  return merged
}

export type HarnessCapabilityVerdict = { profile: HarnessProfile; why: string }

/** The profile capabilities prove, or null when the evidence cannot decide. */
export function classifyHarnessModelCapabilities(
  capabilities: HarnessModelCapabilities,
  rules: HarnessCapabilityRules
): HarnessCapabilityVerdict | null {
  if (capabilities.tier === 'frontier') {
    return { profile: 'frontier-native', why: 'the capability feed lists it as a frontier tier' }
  }
  if (capabilities.tier === 'compact') {
    return { profile: 'guided', why: 'the capability feed lists it as a compact tier' }
  }
  const window = capabilities.contextWindowTokens
  if (window !== undefined && window < rules.minContextWindowTokens) {
    return {
      profile: 'guided',
      why: `its context window (${window} tokens) is below ${rules.minContextWindowTokens}`
    }
  }
  const lacking = rules.requiredCapabilities.filter((key) => capabilities[key] === false)
  if (lacking.length > 0) {
    return { profile: 'guided', why: `it lacks ${lacking.join(', ')}` }
  }
  const unknown = rules.requiredCapabilities.filter((key) => capabilities[key] === undefined)
  if (unknown.length > 0) {
    return null
  }
  return {
    profile: 'frontier-native',
    why: `it supports ${rules.requiredCapabilities.join(', ')}`
  }
}

/** Provider model IDs compare case-insensitively, ignoring surrounding whitespace. */
export function sameHarnessModelId(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase()
}

/** The listing row for `model`: by its ID, else the one alias row that runs it. */
export function findListedModel(
  models: readonly HarnessLiveCatalogModel[],
  model: string
): HarnessLiveCatalogModel | undefined {
  return (
    models.find((row) => sameHarnessModelId(row.id, model)) ??
    models.find((row) => row.resolvedModel && sameHarnessModelId(row.resolvedModel, model))
  )
}

/** The most specific entry for a model: an agent-scoped one beats one for every agent. */
export function findCatalogEntry<T extends { model: string; agent?: string }>(
  entries: readonly T[],
  model: string,
  agent: string | null
): T | undefined {
  const matching = entries.filter(
    (entry) =>
      sameHarnessModelId(entry.model, model) && (entry.agent === undefined || entry.agent === agent)
  )
  return matching.find((entry) => entry.agent !== undefined) ?? matching[0]
}
