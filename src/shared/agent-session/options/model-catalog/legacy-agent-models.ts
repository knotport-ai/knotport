import { claudeModelAlias, claudeModelLineup, claudeVersionedModel } from './claude-model-lineup'
import { compareModelVersions } from './model-version-comparison'

type ListedModel = { id: string; resolvedModel?: string | null; isDefault?: boolean }

const VERSIONED_MODEL_ID = /^([a-z]+)-(\d+(?:\.\d+)*)(?:-([a-z][a-z0-9-]*))?$/

type VersionedModelId = { prefix: string; version: number[]; family: string }

function versionedModelId(id: string): VersionedModelId | null {
  const match = VERSIONED_MODEL_ID.exec(id)
  return match
    ? { prefix: match[1], version: match[2].split('.').map(Number), family: match[3] ?? '' }
    : null
}

// Superseded within its family (6-sol by 6.1-sol), or from an older major line than the newest listed.
// Why one pass: native chat reclassifies on every streamed render.
function supersededCodexModels(models: readonly ListedModel[]): (model: ListedModel) => ModelClass {
  const parsed = new Map<string, VersionedModelId>()
  const newestInFamily = new Map<string, number[]>()
  const newestMajor = new Map<string, number>()
  for (const { id } of models) {
    const own = versionedModelId(id)
    if (!own) {
      continue
    }
    parsed.set(id, own)
    const family = `${own.prefix}\0${own.family}`
    const newest = newestInFamily.get(family)
    if (!newest || compareModelVersions(own.version, newest) > 0) {
      newestInFamily.set(family, own.version)
    }
    newestMajor.set(own.prefix, Math.max(newestMajor.get(own.prefix) ?? 0, own.version[0]))
  }
  return ({ id }) => {
    const own = parsed.get(id)
    return own &&
      (compareModelVersions(newestInFamily.get(`${own.prefix}\0${own.family}`) ?? [], own.version) >
        0 ||
        (newestMajor.get(own.prefix) ?? 0) > own.version[0])
      ? 'legacy'
      : null
  }
}

// Hidden only when the row names the versioned model it runs and is that family's short name
// (opus → claude-opus-5-5). Other covered names (opusplan) and rows a saved list or older host
// lists without that proof (opus beside claude-opus-5-5) only move down.
function coveredClaudeAliases(models: readonly ListedModel[]): (model: ListedModel) => ModelClass {
  const selfResolved = new Set<string>()
  const versionedFamilies = new Set<string>()
  for (const row of models) {
    if (row.resolvedModel === row.id) {
      selfResolved.add(row.id)
    }
    const family = claudeVersionedFamily(row.id)
    if (family) {
      versionedFamilies.add(family)
    }
  }
  return (model) => {
    const alias = claudeModelAlias(model.id)
    const family = alias ? `${alias.family}${alias.window}` : null
    const resolved = model.resolvedModel
    if (resolved && resolved !== model.id) {
      if (!selfResolved.has(resolved)) {
        return null
      }
      return family && claudeVersionedFamily(resolved) === family ? 'hidden' : 'legacy'
    }
    return family && versionedFamilies.has(family) ? 'legacy' : null
  }
}

function claudeVersionedFamily(id: string): string | null {
  const versioned = claudeVersionedModel(id)
  return versioned ? `${versioned.family}${versioned.window}` : null
}

// Covered aliases first: one that names a listed model hides rather than moves down.
function supersededClaudeModels(
  models: readonly ListedModel[]
): (model: ListedModel) => ModelClass {
  const aliasClass = coveredClaudeAliases(models)
  const { follows } = claudeModelLineup(models)
  return (model) => aliasClass(model) ?? (follows(model.id) ? 'legacy' : null)
}

type ModelClass = 'legacy' | 'hidden' | null

/** Superseded rows, which pickers list after the current ones, and rows they list only while one is the current choice. */
export type AgentModelClasses = { legacy: ReadonlySet<string>; hidden: ReadonlySet<string> }

const NONE: AgentModelClasses = { legacy: new Set(), hidden: new Set() }
// Why weak and per list: native chat reclassifies on every streamed render; catalogs are replaced, never mutated.
const classified = new WeakMap<readonly ListedModel[], Map<string, AgentModelClasses>>()

/** The default and unrecognized ids are never superseded or hidden. */
export function classifyAgentModels(
  agent: string,
  models: readonly ListedModel[]
): AgentModelClasses {
  if ((agent !== 'claude' && agent !== 'codex') || models.length === 0) {
    return NONE
  }
  const byAgent = classified.get(models) ?? new Map<string, AgentModelClasses>()
  const cached = byAgent.get(agent)
  if (cached) {
    return cached
  }
  const classOf =
    agent === 'claude' ? supersededClaudeModels(models) : supersededCodexModels(models)
  const classes = { legacy: new Set<string>(), hidden: new Set<string>() }
  for (const model of models) {
    const modelClass = model.isDefault ? null : classOf(model)
    if (modelClass) {
      classes[modelClass].add(model.id)
    }
  }
  byAgent.set(agent, classes)
  classified.set(models, byAgent)
  return classes
}

/** One flat list for a picker: Claude's current models in listing order, then its superseded ones newest
 *  first, since its CLI lists Haiku 4.5 above Sonnet 5. Other agents already list newest first. */
export function orderAgentModels<TModel extends ListedModel>(
  agent: string,
  models: readonly TModel[],
  { legacy }: AgentModelClasses = classifyAgentModels(agent, models)
): TModel[] {
  if (agent !== 'claude' || legacy.size === 0) {
    return [...models]
  }
  const version = ({ id }: TModel) => claudeVersionedModel(id)?.version ?? []
  return [
    ...models.filter(({ id }) => !legacy.has(id)),
    ...models
      .filter(({ id }) => legacy.has(id))
      .sort((left, right) => compareModelVersions(version(right), version(left)))
  ]
}
