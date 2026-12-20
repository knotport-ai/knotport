/**
 * Harness arm definitions for KP-Bench ablation and parity runs.
 *
 * Every arm is a content-addressed bundle of five factors (preamble, tool surface, skill profile,
 * meter config, friction config). The bundle catalog lives next to the eval host that renders it,
 * so the bench and the host hash and render the same bytes. Legacy arm ids stay valid and resolve
 * to their bundle through aliases.
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const EVAL_DIR = path.join(REPO_ROOT, 'src/cli/bot-orchestration-eval')

export const ARM_BUNDLE_CATALOG_PATH = path.join(
  EVAL_DIR,
  'bot-orchestration-eval-arm-bundles.json'
)

/** Sources that turn a bundle into the text and flags an agent sees. */
export const HARNESS_RENDER_SOURCES = Object.freeze([
  'src/main/bots/bot-preamble.ts',
  'src/main/bots/bot-process-guidance.ts',
  'src/shared/harness/harness-profile.ts',
  'src/shared/harness/meter.ts',
  'src/cli/bot-orchestration-eval/bot-orchestration-eval-arm-preamble.ts',
  'src/cli/bot-orchestration-eval/bot-orchestration-eval-arm-bundles.json',
  'src/cli/bot-orchestration-eval/bot-orchestration-eval-legacy-preamble.ts'
])

export const ARM_FACTOR_KEYS = Object.freeze([
  'preamble',
  'toolSurface',
  'skillProfile',
  'meterConfig',
  'frictionConfig'
])

/** Legacy arm ids, kept for existing manifests, scorecards, and CLI flags. */
export const ARM_IDS = Object.freeze([
  'full-current',
  'frontier-native',
  'guided',
  'hobbled-control',
  'bare'
])

export const CORE_ARM_IDS = Object.freeze(['U', 'C', 'H', 'bare'])
export const AUDIT_ARM_IDS = Object.freeze(['U+VR', 'U+PR', 'U+MD', 'U+FP', 'U+NT', 'U+NB', 'U+BO'])
export const ALL_ARM_IDS = Object.freeze([
  ...new Set([...ARM_IDS, ...CORE_ARM_IDS, ...AUDIT_ARM_IDS])
])

/** Sorted-key JSON so equal values hash equally regardless of key order. */
export function canonicalJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).toSorted()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex')
}

export function loadArmBundleCatalog(catalogPath = ARM_BUNDLE_CATALOG_PATH) {
  return JSON.parse(readFileSync(catalogPath, 'utf8'))
}

const CATALOG = loadArmBundleCatalog()

/** Bundle id an arm id resolves to (`frontier-native` -> `U`), or null when unknown. */
export function resolveBundleId(armId, catalog = CATALOG) {
  if (typeof armId !== 'string') {
    return null
  }
  if (Object.hasOwn(catalog.arms, armId)) {
    return armId
  }
  return Object.hasOwn(catalog.aliases, armId) ? catalog.aliases[armId] : null
}

function lookup(table, key, kind) {
  if (!Object.hasOwn(table, key)) {
    throw new Error(`Arm bundle catalog has no ${kind} "${key}"`)
  }
  return table[key]
}

/** Expand a bundle's named references into the literal factor values that get hashed. */
export function resolveArmFactors(armId, catalog = CATALOG) {
  const bundleId = resolveBundleId(armId, catalog)
  if (!bundleId) {
    throw new Error(
      `Unknown KP-Bench arm "${String(armId)}". Expected one of: ${ALL_ARM_IDS.join(', ')}`
    )
  }
  const { factors } = catalog.arms[bundleId]
  return {
    preamble: {
      base: factors.preamble.base,
      addenda: factors.preamble.addenda.map((id) => ({
        id,
        text: lookup(catalog.addenda, id, 'addendum')
      }))
    },
    toolSurface: lookup(catalog.toolSurfaces, factors.toolSurface, 'tool surface'),
    skillProfile: factors.skillProfile,
    meterConfig: lookup(catalog.meterConfigs, factors.meterConfig, 'meter config'),
    frictionConfig: lookup(catalog.frictionConfigs, factors.frictionConfig, 'friction config')
  }
}

export function computeArmSha(factors) {
  return sha256(
    canonicalJson(Object.fromEntries(ARM_FACTOR_KEYS.map((key) => [key, factors[key]])))
  )
}

/** Factor keys whose resolved values differ between two arms. */
export function diffArmFactors(leftId, rightId, catalog = CATALOG) {
  const left = resolveArmFactors(leftId, catalog)
  const right = resolveArmFactors(rightId, catalog)
  return ARM_FACTOR_KEYS.filter((key) => canonicalJson(left[key]) !== canonicalJson(right[key]))
}

export function buildArmBundle(armId, catalog = CATALOG) {
  const factors = resolveArmFactors(armId, catalog)
  const bundleId = resolveBundleId(armId, catalog)
  const entry = catalog.arms[bundleId]
  return {
    id: bundleId,
    requestedId: armId,
    role: entry.role,
    label: entry.label,
    defaultNestedDepth: entry.defaultNestedDepth,
    factors,
    armSha: computeArmSha(factors)
  }
}

/**
 * Harness sha for a trial: the arm bundle plus the bytes of every source that renders it, so a
 * change to the preamble builder or the meter changes the recorded harness even when the bundle
 * does not.
 */
export function computeHarnessSha(armId, { repoRoot = REPO_ROOT, catalog = CATALOG } = {}) {
  const hash = createHash('sha256')
  hash.update(`arm:${buildArmBundle(armId, catalog).armSha}\n`)
  for (const relativePath of HARNESS_RENDER_SOURCES) {
    const absolute = path.join(repoRoot, relativePath)
    const digest = existsSync(absolute) ? sha256(readFileSync(absolute)) : 'missing'
    hash.update(`${relativePath}:${digest}\n`)
  }
  return hash.digest('hex')
}

const LEGACY_DESCRIPTIONS = Object.freeze({
  'full-current': {
    label: 'Full Current (Pre-Unhobbling Baseline)',
    description:
      'Pinned pre-unhobbling Knotport harness baseline with legacy preamble rules and process scripts.'
  },
  'frontier-native': {
    label: 'Frontier Native (Unhobbled)',
    description:
      'Minimal boundary-only preamble, progressive-disclosure skill guides, live resource meter, and depth cap 2.'
  },
  guided: {
    label: 'Guided (Mid/Small Model Profile)',
    description:
      'Boundary preamble plus inline process guidance and first-run guidance, with live resource meter and depth cap 4.'
  },
  'hobbled-control': {
    label: 'Hobbled Control (Positive Control)',
    description: 'Alias of arm H: the unhobbled profile plus every planted anti-pattern.'
  },
  bare: {
    label: 'Bare Agent CLI',
    description:
      'Raw underlying agent CLI invoked with only the task instruction and no Knotport preamble.'
  }
})

function buildDefinition(armId) {
  const bundle = buildArmBundle(armId)
  const { factors } = bundle
  const legacy = LEGACY_DESCRIPTIONS[armId]
  return Object.freeze({
    id: armId,
    profile: armId,
    bundleId: bundle.id,
    role: bundle.role,
    label: legacy?.label ?? bundle.label,
    description: legacy?.description ?? bundle.label,
    armSha: bundle.armSha,
    harnessSha: null,
    cliFlags: Object.freeze(
      factors.preamble.base === 'bare' || factors.preamble.base === 'legacy-guided'
        ? []
        : ['--harness-profile', factors.skillProfile]
    ),
    inlinesProcessGuidance: ['guided', 'legacy-guided'].includes(factors.preamble.base),
    includesMeter: factors.meterConfig.enabled,
    defaultNestedDepth: bundle.defaultNestedDepth
  })
}

export const HARNESS_ARMS = Object.freeze(
  Object.fromEntries(ALL_ARM_IDS.map((armId) => [armId, buildDefinition(armId)]))
)

export function isValidArmId(armId) {
  return typeof armId === 'string' && Object.hasOwn(HARNESS_ARMS, armId)
}

export function getArmDefinition(armId) {
  if (!isValidArmId(armId)) {
    throw new Error(
      `Unknown KP-Bench arm "${String(armId)}". Expected one of: ${ALL_ARM_IDS.join(', ')}`
    )
  }
  return HARNESS_ARMS[armId]
}

/** Legacy arm definitions (the five ids existing manifests use). */
export function listArmDefinitions() {
  return ARM_IDS.map((id) => HARNESS_ARMS[id])
}

/** Materialize an arm descriptor for inclusion in scorecard.json. */
export function buildScorecardArmEntry({
  id,
  model = null,
  agent = null,
  agentVersion = null,
  harnessSha = null
}) {
  const def = getArmDefinition(id)
  return {
    id: def.id,
    profile: def.profile,
    model: model ?? null,
    agent: agent ?? null,
    agentVersion: agentVersion ?? null,
    harnessSha: harnessSha ?? def.harnessSha,
    armSha: def.armSha
  }
}
