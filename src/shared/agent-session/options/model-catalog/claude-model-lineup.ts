import { compareModelVersions } from './model-version-comparison'

// The families Claude's own picker leads with, in its order. Versions stay out of it, so a host
// with an older CLI leads with the newest models that CLI lists.
const LEAD_FAMILIES = ['opus', 'fable', 'sonnet']
/** Current, but listed with the superseded models while a lead model is listed. Other families (mythos) follow the leads. */
const FOLLOWING_FAMILY = 'haiku'

const CLAUDE_ALIAS_ID = /^([a-z]+)(\[1m\])?$/
// A trailing eight-digit part is a release date, not a version.
const CLAUDE_VERSIONED_ID = /^claude-([a-z]+)-(\d{1,2}(?:-\d{1,2})*)(?:-\d{8})?(\[1m\])?$/

/** `window` is the context suffix (`[1m]`), empty without one. */
export type ClaudeModelName = { family: string; window: string }
export type ClaudeVersionedModel = ClaudeModelName & { version: number[] }

export function claudeModelAlias(id: string): ClaudeModelName | null {
  const match = CLAUDE_ALIAS_ID.exec(id)
  return match ? { family: match[1], window: match[2] ?? '' } : null
}

export function claudeVersionedModel(id: string): ClaudeVersionedModel | null {
  const match = CLAUDE_VERSIONED_ID.exec(id)
  return match
    ? { family: match[1], version: match[2].split('-').map(Number), window: match[3] ?? '' }
    : null
}

export type ClaudeModelLineup = {
  /** Place among the lead models; every other row shares the place after them. */
  place: (id: string) => number
  /** Superseded in its family, or a current model of the following family. */
  follows: (id: string) => boolean
}

/** Unrecognized ids (gateway and provider routes) follow the leads and are never superseded. */
export function claudeModelLineup(models: readonly { id: string }[]): ClaudeModelLineup {
  const newest = new Map<string, number[]>()
  for (const { id } of models) {
    const own = claudeVersionedModel(id)
    const known = own && newest.get(own.family)
    if (own && (!known || compareModelVersions(own.version, known) > 0)) {
      newest.set(own.family, own.version)
    }
  }
  const superseded = (own: ClaudeVersionedModel) =>
    compareModelVersions(newest.get(own.family) ?? own.version, own.version) > 0
  const place = (id: string): number => {
    const own = claudeVersionedModel(id)
    const alias = own ? null : claudeModelAlias(id)
    // An alias leads only for a family the list names no version of.
    const family = own
      ? superseded(own)
        ? null
        : own.family
      : alias && !newest.has(alias.family)
        ? alias.family
        : null
    const lead = family === null ? -1 : LEAD_FAMILIES.indexOf(family)
    return lead === -1 ? LEAD_FAMILIES.length : lead
  }
  const hasLead = models.some(({ id }) => place(id) < LEAD_FAMILIES.length)
  return {
    place,
    follows: (id) => {
      const own = claudeVersionedModel(id)
      return (
        (own !== null && superseded(own)) ||
        (hasLead && (own ?? claudeModelAlias(id))?.family === FOLLOWING_FAMILY)
      )
    }
  }
}

/** The newest Opus, Fable and Sonnet first, then the CLI's own order: it lists Opus 5.5 before Fable 5.2. */
export function leadingClaudeModelsFirst<TModel extends { id: string }>(
  models: readonly TModel[]
): TModel[] {
  const { place } = claudeModelLineup(models)
  return [...models].sort((left, right) => place(left.id) - place(right.id))
}
