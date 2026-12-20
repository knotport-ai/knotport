// Harness profiles: how much process scaffolding Knotport wraps around an agent's work.
// `frontier-native` trusts a model that plans, reasons and verifies natively; `guided` inlines
// step-by-step process guidance. Active profile knobs govern prompt guidance, first-run scripts,
// helper nesting depth, tool output caps, meter cadence, time budgets, pacing, task-kind effort
// defaults, verification mode, and bounded verification retries. It never changes a security
// boundary or a boundary rule; a unit test keeps it out of security and shared-group code.

import { TOOL_OUTPUT_MAX_CHARS } from '../tool-output-limits'
import { NESTED_WORKER_MAX_DEPTH_DEFAULT } from '../orchestration/workers/nested-worker-depth'
import {
  classifyHarnessModelCapabilities,
  DEFAULT_HARNESS_CAPABILITY_RULES,
  liveModelCapabilities,
  mergeHarnessModelCapabilities,
  findCatalogEntry,
  sameHarnessModelId,
  type HarnessLiveModelCatalog,
  type HarnessModelCapabilities
} from './harness-model-capabilities'
import type {
  HarnessProfileCatalogOrigin,
  HarnessProfileCatalogSnapshot
} from './harness-profile-catalog'

export const HARNESS_PROFILES = ['frontier-native', 'guided'] as const
export type HarnessProfile = (typeof HARNESS_PROFILES)[number]

/** Why a worker runs apart from its coordinator (`--isolation`). */
export const HARNESS_ISOLATION_REASONS = [
  'filesystem',
  'backend',
  'context',
  'verification'
] as const
export type HarnessIsolationReason = (typeof HARNESS_ISOLATION_REASONS)[number]

/** Resolution priority, highest first. */
export const HARNESS_PROFILE_REASONS = [
  'explicit-flag',
  'benchmark-override',
  'live-catalog-capability',
  'fallback-guided'
] as const
export type HarnessProfileReason = (typeof HARNESS_PROFILE_REASONS)[number]

/** Where the fact that decided a resolution came from. */
export type HarnessCatalogSource =
  | 'flag'
  | `override-${HarnessProfileCatalogOrigin}`
  | 'live-provider-catalog'
  | `capability-feed-${HarnessProfileCatalogOrigin}`
  | 'none'

export type HarnessProfileResolution = {
  profile: HarnessProfile
  reason: HarnessProfileReason
  model: string | null
  agent: string | null
  catalogSource: HarnessCatalogSource
  /** ISO time of the deciding source: the live listing or the catalog copy. Null for a flag. */
  catalogUpdatedAt: string | null
  /** One sentence on why, for people and logs. */
  detail: string
  /** The capabilities a live-catalog resolution was decided on. */
  capabilities?: HarnessModelCapabilities
}

/** Pacing guidance for a Dispatch (`quick` or `thorough`). */
export const HARNESS_PACING_MODES = ['thorough', 'quick'] as const
export type HarnessPacing = (typeof HARNESS_PACING_MODES)[number]

/** Task classes used to route default reasoning effort without prompt boosters. */
export const HARNESS_TASK_KINDS = [
  'investigation',
  'implementation',
  'review',
  'mechanical'
] as const
export type HarnessTaskKind = (typeof HARNESS_TASK_KINDS)[number]

export const HARNESS_EFFORT_LEVELS = ['low', 'medium', 'high'] as const
export type HarnessEffortLevel = (typeof HARNESS_EFFORT_LEVELS)[number]

export type HarnessMeterCadence = 'every-turn' | 'milestones'
export type HarnessVerificationMode = 'checklist' | 'self-directed'

/** Default wall-clock budget for guided Dispatches (2 hours). */
export const DEFAULT_GUIDED_TIME_BUDGET_MS = 2 * 60 * 60 * 1000
/** Default maximum verification retries before requiring owner decision or --force-retry. */
export const DEFAULT_MAX_VERIFICATION_RETRIES = 3

const DEFAULT_EFFORT_BY_TASK_KIND: Readonly<Record<HarnessTaskKind, HarnessEffortLevel>> =
  Object.freeze({
    investigation: 'high',
    implementation: 'medium',
    review: 'high',
    mechanical: 'low'
  })

/** What a profile tunes across prompts, admission, output limits, meter, effort and retries. */
export type HarnessProfileKnobs = {
  /** Inline step-by-step process guidance into worker and bot prompts. */
  inlineProcessGuidance: boolean
  /** Inline a first-run script for the opening moves. */
  inlineFirstRunScript: boolean
  /** Default nesting depth for helpers a worker may start. */
  nestedWorkerDepthDefault: number
  /** Largest tool answer handed to the agent at once. */
  toolOutputMaxChars: number
  /** How often progress is metered back to the coordinator or bot session. */
  meterCadence: HarnessMeterCadence
  /** How a worker shows its work is done. */
  verificationMode: HarnessVerificationMode
  /** Default wall-clock budget in milliseconds; null means unbounded. */
  defaultTimeBudgetMs: number | null
  /** Default pacing mode when not explicitly supplied. */
  defaultPacing: HarnessPacing
  /** Default reasoning effort per task class when --effort is omitted. */
  effortByTaskKind: Readonly<Record<HarnessTaskKind, HarnessEffortLevel>>
  /** Maximum verification retry attempts before escalating for owner decision. */
  maxVerificationRetries: number
}

export const HARNESS_PROFILE_KNOBS: Readonly<Record<HarnessProfile, HarnessProfileKnobs>> = {
  'frontier-native': {
    inlineProcessGuidance: false,
    inlineFirstRunScript: false,
    nestedWorkerDepthDefault: 2,
    toolOutputMaxChars: TOOL_OUTPUT_MAX_CHARS * 3,
    meterCadence: 'milestones',
    verificationMode: 'self-directed',
    defaultTimeBudgetMs: null,
    defaultPacing: 'thorough',
    effortByTaskKind: DEFAULT_EFFORT_BY_TASK_KIND,
    maxVerificationRetries: DEFAULT_MAX_VERIFICATION_RETRIES
  },
  guided: {
    inlineProcessGuidance: true,
    inlineFirstRunScript: true,
    nestedWorkerDepthDefault: NESTED_WORKER_MAX_DEPTH_DEFAULT,
    toolOutputMaxChars: TOOL_OUTPUT_MAX_CHARS,
    meterCadence: 'every-turn',
    verificationMode: 'checklist',
    defaultTimeBudgetMs: DEFAULT_GUIDED_TIME_BUDGET_MS,
    defaultPacing: 'thorough',
    effortByTaskKind: DEFAULT_EFFORT_BY_TASK_KIND,
    maxVerificationRetries: DEFAULT_MAX_VERIFICATION_RETRIES
  }
}

/** A Dispatch with no recorded profile keeps guided prompts, as before profiles existed. */
export function harnessProfileOrGuided(profile: HarnessProfile | null | undefined): HarnessProfile {
  return profile === 'frontier-native' ? 'frontier-native' : 'guided'
}

/** Active profile knobs for `profile` (defaulting to guided when absent). */
export function harnessProfileKnobs(
  profile: HarnessProfile | null | undefined
): HarnessProfileKnobs {
  return HARNESS_PROFILE_KNOBS[harnessProfileOrGuided(profile)]
}

/** A recorded profile's default nesting depth applies while the desktop setting is at its default;
 *  a depth the user chose wins. Either way a profile can only lower the setting, never raise it. */
export function harnessNestedWorkerMaxDepth(
  settingMaxDepth: number,
  profile: HarnessProfile | null | undefined,
  catalogDepthOverride?: number | null
): number {
  const knobDepth =
    typeof catalogDepthOverride === 'number' &&
    Number.isSafeInteger(catalogDepthOverride) &&
    catalogDepthOverride >= 1
      ? catalogDepthOverride
      : profile && isHarnessProfile(profile)
        ? HARNESS_PROFILE_KNOBS[profile].nestedWorkerDepthDefault
        : null
  return knobDepth !== null && settingMaxDepth === NESTED_WORKER_MAX_DEPTH_DEFAULT
    ? Math.min(settingMaxDepth, knobDepth)
    : settingMaxDepth
}

export function isHarnessPacing(value: unknown): value is HarnessPacing {
  return HARNESS_PACING_MODES.some((mode) => mode === value)
}

export function isHarnessTaskKind(value: unknown): value is HarnessTaskKind {
  return HARNESS_TASK_KINDS.some((kind) => kind === value)
}

/** What a Dispatch records from `--harness-profile` and `--isolation`. */
export type HarnessDispatchStamp = {
  harnessProfile?: HarnessProfile | null
  isolationReason?: HarnessIsolationReason | null
}

export function isHarnessProfile(value: unknown): value is HarnessProfile {
  return HARNESS_PROFILES.some((profile) => profile === value)
}

export function isHarnessIsolationReason(value: unknown): value is HarnessIsolationReason {
  return HARNESS_ISOLATION_REASONS.some((reason) => reason === value)
}

export type HarnessProfileInput = {
  /** `--harness-profile`, already validated. */
  explicitProfile?: HarnessProfile | null
  agent?: string | null
  /** The model to classify; absent classifies the live listing's default model. */
  model?: string | null
  /** The refreshed (or bundled) override and capability catalog. */
  catalog?: HarnessProfileCatalogSnapshot | null
  /** The agent's live provider model listing, when the host could serve one. */
  liveCatalog?: HarnessLiveModelCatalog | null
}

function isoTime(epochMs: number): string | null {
  return Number.isFinite(epochMs) ? new Date(epochMs).toISOString() : null
}

/** Pure and deterministic: the same input always resolves the same way, and nothing is read here. */
export function resolveHarnessProfile(input: HarnessProfileInput): HarnessProfileResolution {
  const agent = input.agent?.trim() || null
  const live =
    input.liveCatalog && (!agent || input.liveCatalog.agent === agent) ? input.liveCatalog : null
  const liveDefault = live?.models.find((row) => row.isDefault)?.id ?? null
  const model = input.model?.trim() || liveDefault
  const resolvedAgent = agent ?? live?.agent ?? null
  const base = { model, agent: resolvedAgent }

  if (input.explicitProfile) {
    return {
      ...base,
      profile: input.explicitProfile,
      reason: 'explicit-flag',
      catalogSource: 'flag',
      catalogUpdatedAt: null,
      detail: `--harness-profile ${input.explicitProfile} was passed.`
    }
  }
  if (!model) {
    return fallback(base, 'No model was named and no live listing reported a default model.')
  }

  const catalog = input.catalog ?? null
  const override = catalog && findCatalogEntry(catalog.document.overrides, model, resolvedAgent)
  if (catalog && override) {
    return {
      ...base,
      profile: override.profile,
      reason: 'benchmark-override',
      catalogSource: `override-${catalog.origin}`,
      catalogUpdatedAt: catalog.updatedAt,
      detail: `A measured override pins ${model} to ${override.profile}${override.evidence ? ` (${override.evidence})` : ''}.`
    }
  }

  const rules = catalog?.document.rules ?? DEFAULT_HARNESS_CAPABILITY_RULES
  const listed = live?.models.find((row) => sameHarnessModelId(row.id, model))
  const curated = catalog
    ? findCatalogEntry(catalog.document.capabilities, model, resolvedAgent)
    : undefined
  if (listed || curated) {
    const capabilities = mergeHarnessModelCapabilities(
      listed ? liveModelCapabilities(listed, rules) : {},
      curated?.capabilities
    )
    const verdict = classifyHarnessModelCapabilities(capabilities, rules)
    if (verdict) {
      return {
        ...base,
        profile: verdict.profile,
        reason: 'live-catalog-capability',
        catalogSource:
          listed || !catalog ? 'live-provider-catalog' : `capability-feed-${catalog.origin}`,
        catalogUpdatedAt: listed && live ? isoTime(live.fetchedAt) : (catalog?.updatedAt ?? null),
        detail: `${model} resolves to ${verdict.profile} because ${verdict.why}.`,
        capabilities
      }
    }
    return fallback(base, `The capabilities known for ${model} cannot decide a profile yet.`)
  }
  return fallback(base, `No live listing or capability feed describes ${model}.`)
}

/** Resolves a profile with an optional environment variable override taking highest precedence. */
export function resolveProfileWithEnvOverride(
  env: Readonly<Record<string, string | undefined>>,
  envVar: string,
  context?: Omit<HarnessProfileInput, 'explicitProfile'>
): HarnessProfileResolution {
  const raw = env[envVar]?.trim()
  const explicitProfile = isHarnessProfile(raw) ? raw : null
  return resolveHarnessProfile({
    explicitProfile,
    agent: context?.agent ?? null,
    model: context?.model ?? null,
    catalog: context?.catalog ?? null,
    liveCatalog: context?.liveCatalog ?? null
  })
}

function fallback(
  base: { model: string | null; agent: string | null },
  detail: string
): HarnessProfileResolution {
  return {
    ...base,
    profile: 'guided',
    reason: 'fallback-guided',
    catalogSource: 'none',
    catalogUpdatedAt: null,
    detail: `${detail} Falling back to guided.`
  }
}
