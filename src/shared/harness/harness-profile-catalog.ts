// The refreshable harness profile catalog: capability rules, benchmark overrides and curated model
// capabilities. The bundled copy below mirrors config/harness-profiles.jsonc and only documents the
// rules and where to refresh from; model facts arrive from live listings and the refreshed feed.

import { parse as parseJsonc, type ParseError } from 'jsonc-parser'
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  DEFAULT_HARNESS_CAPABILITY_RULES,
  HARNESS_MODEL_TIERS,
  HARNESS_REQUIRED_CAPABILITY_KEYS,
  type HarnessCapabilityRules,
  type HarnessModelCapabilities
} from './harness-model-capabilities'
import type { HarnessProfile } from './harness-profile'

export const HARNESS_PROFILE_CATALOG_VERSION = 1

// Kept here so this module imports only types from harness-profile.ts (no import cycle); a unit
// test pins it to HARNESS_PROFILES.
export const CATALOG_PROFILE_VALUES = [
  'frontier-native',
  'guided'
] as const satisfies readonly HarnessProfile[]

/** A measured result (such as a benchmark scorecard) pinning one model's profile. */
export type HarnessProfileOverride = {
  /** Exact provider model ID, compared case-insensitively. */
  model: string
  /** Limits the override to one agent; absent applies to every agent listing the model. */
  agent?: string
  profile: HarnessProfile
  /** Optional measured nesting-depth default for this override. */
  nestedWorkerDepthDefault?: number
  /** Where the measurement came from, for people reading the resolution. */
  evidence?: string
}

/** Curated capabilities for one model, laid over what its live listing implies. */
export type HarnessCapabilityFeedEntry = {
  model: string
  agent?: string
  capabilities: HarnessModelCapabilities
}

export type HarnessProfileCatalogDocument = {
  version: typeof HARNESS_PROFILE_CATALOG_VERSION
  refresh: {
    /** Where a newer copy of this document is published; null turns refreshing off. */
    url: string | null
    /** How long a fetched copy is served before it is checked again. */
    ttlSeconds: number
  }
  rules: HarnessCapabilityRules
  overrides: HarnessProfileOverride[]
  capabilities: HarnessCapabilityFeedEntry[]
}

/** Which copy of the catalog a resolution read. */
export type HarnessProfileCatalogOrigin = 'user-cache' | 'bundled'

export type HarnessProfileCatalogSnapshot = {
  document: HarnessProfileCatalogDocument
  origin: HarnessProfileCatalogOrigin
  /** ISO time the copy was last fetched or confirmed current; null for the bundled copy. */
  updatedAt: string | null
  /** The copy is older than its TTL and could not be confirmed. */
  stale?: true
}

export const HARNESS_PROFILE_FEED_URL =
  'https://raw.githubusercontent.com/knotport-ai/knotport/main/config/harness-profiles.jsonc'

export const BUNDLED_HARNESS_PROFILE_CATALOG: HarnessProfileCatalogDocument = {
  version: HARNESS_PROFILE_CATALOG_VERSION,
  refresh: { url: HARNESS_PROFILE_FEED_URL, ttlSeconds: 86_400 },
  rules: DEFAULT_HARNESS_CAPABILITY_RULES,
  overrides: [],
  capabilities: []
}

export const BUNDLED_HARNESS_PROFILE_SNAPSHOT: HarnessProfileCatalogSnapshot = {
  document: BUNDLED_HARNESS_PROFILE_CATALOG,
  origin: 'bundled',
  updatedAt: null
}

const ModelId = lazyZodSchema(() => z.string().trim().min(1).max(256))

const CapabilitiesSchema = lazyZodSchema(() =>
  z.object({
    effortParameter: z.boolean().optional(),
    extendedThinking: z.boolean().optional(),
    interleavedThinking: z.boolean().optional(),
    contextWindowTokens: z.number().int().positive().optional(),
    tier: z.enum(HARNESS_MODEL_TIERS).optional()
  })
)

const CatalogDocumentSchema = lazyZodSchema(() =>
  z.object({
    version: z.literal(HARNESS_PROFILE_CATALOG_VERSION),
    refresh: z.object({
      url: z.string().url().startsWith('https://').nullable(),
      ttlSeconds: z.number().int().min(60).max(2_592_000)
    }),
    rules: z.object({
      thinkingEffortLevels: z.array(z.string().trim().min(1).max(64)).max(32),
      minContextWindowTokens: z.number().int().nonnegative(),
      requiredCapabilities: z.array(z.enum(HARNESS_REQUIRED_CAPABILITY_KEYS)).min(1)
    }),
    overrides: z
      .array(
        z.object({
          model: ModelId,
          agent: ModelId.optional(),
          profile: z.enum(CATALOG_PROFILE_VALUES),
          nestedWorkerDepthDefault: z.number().int().positive().max(32).optional(),
          evidence: z.string().max(512).optional()
        })
      )
      .max(2_000),
    capabilities: z
      .array(
        z.object({ model: ModelId, agent: ModelId.optional(), capabilities: CapabilitiesSchema })
      )
      .max(5_000)
  })
)

/** Parses a JSONC catalog document; throws with a readable message when it is malformed. */
export function parseHarnessProfileCatalog(text: string): HarnessProfileCatalogDocument {
  const errors: ParseError[] = []
  const raw: unknown = parseJsonc(text, errors, { allowTrailingComma: true })
  if (errors.length > 0) {
    throw new Error(`Harness profile catalog is not valid JSONC (offset ${errors[0].offset}).`)
  }
  return readHarnessProfileCatalog(raw)
}

/** Validates an already-parsed catalog document. */
export function readHarnessProfileCatalog(raw: unknown): HarnessProfileCatalogDocument {
  const parsed = CatalogDocumentSchema.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new Error(
      `Harness profile catalog is invalid at ${issue?.path.join('.') || '(root)'}: ${issue?.message ?? 'unknown error'}`
    )
  }
  return parsed.data
}
