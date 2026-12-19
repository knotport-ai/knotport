import {
  HARNESS_PROFILES,
  isHarnessProfile,
  type HarnessProfile
} from '../../shared/harness/harness-profile'
import { getPresentStringFlag } from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'
import { writeStdoutLine } from '../output/stdout-line'
import {
  loadCanonicalGuides,
  requireTopic,
  type BundledSkillGuide,
  type BundledSkillGuideCard,
  type BundledSkillGuideReference
} from './bundled-skill-guide-table'
import {
  filterHostCapabilityBlocks,
  hasHostCapabilityBlocks,
  readEnabledHostCapabilities
} from './skill-guide-host-gate'
import { filterGuideProfileBlocks, resolveEnvOrDefaultProfile } from './skill-guide-profile-filter'

type GuideSelection = {
  full: boolean
  card: string | null
  reference: string | null
  listReferences: boolean
  profile: HarnessProfile
}
type HostGate = (markdown: string) => Promise<string>

// Query the host at most once, and only when the served text has host-gated blocks.
function createHostGate(ctx: HandlerContext): HostGate {
  let enabled: ReturnType<typeof readEnabledHostCapabilities> | undefined
  return async (markdown) => {
    if (!hasHostCapabilityBlocks(markdown)) {
      return markdown
    }
    enabled ??= readEnabledHostCapabilities(ctx)
    return filterHostCapabilityBlocks(markdown, await enabled)
  }
}

// Accept references/<file>.md exactly as published in the kernel's gate table.
function normalizeReferenceSelector(value: string): string {
  return value
    .trim()
    .replace(/^references\//, '')
    .replace(/\.md$/, '')
}

// Accept cards/<file>.md or bare <name> selectors.
function normalizeCardSelector(value: string): string {
  return value
    .trim()
    .replace(/^cards\//, '')
    .replace(/\.md$/, '')
}

function resolveProfileFlag(flags: Map<string, string | boolean>): HarnessProfile {
  const explicit = getPresentStringFlag(flags, 'profile')
  if (explicit !== undefined && !isHarnessProfile(explicit)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--profile must be one of ${HARNESS_PROFILES.join(', ')}.`
    )
  }
  return resolveEnvOrDefaultProfile(explicit)
}

function resolveSelection(flags: Map<string, string | boolean>): GuideSelection {
  const full = flags.has('full')
  const listReferences = flags.get('references') === true
  const requestedReference = flags.get('reference')
  const hasReference = flags.has('reference')
  const requestedCard = flags.get('card')
  const hasCard = flags.has('card')
  if (hasCard && (full || hasReference || listReferences)) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Use --card alone, not with --full, --reference, or --references.'
    )
  }
  if (listReferences && full) {
    throw new RuntimeClientError('invalid_argument', 'Use either --references or --full, not both.')
  }
  if (listReferences && hasReference) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Use either --references or --reference, not both.'
    )
  }
  if (full && hasReference) {
    throw new RuntimeClientError('invalid_argument', 'Use either --full or --reference, not both.')
  }
  if (hasCard && (typeof requestedCard !== 'string' || requestedCard.trim().length === 0)) {
    throw new RuntimeClientError('invalid_argument', 'Missing required --card')
  }
  if (
    hasReference &&
    (typeof requestedReference !== 'string' || requestedReference.trim().length === 0)
  ) {
    throw new RuntimeClientError('invalid_argument', 'Missing required --reference')
  }
  return {
    full,
    card: typeof requestedCard === 'string' ? requestedCard : null,
    reference: typeof requestedReference === 'string' ? requestedReference : null,
    listReferences,
    profile: resolveProfileFlag(flags)
  }
}

function requireCard(guide: BundledSkillGuide, requested: string): BundledSkillGuideCard {
  if (guide.cards.length === 0) {
    throw new RuntimeClientError('invalid_argument', `Guide "${guide.name}" has no bundled cards.`)
  }
  const selector = normalizeCardSelector(requested)
  const match = guide.cards.find((card) => card.name === selector)
  if (!match) {
    const available = guide.cards.map((card) => card.name).join(', ')
    throw new RuntimeClientError(
      'invalid_argument',
      `Unknown card "${requested}" for ${guide.name}. Available: ${available}`
    )
  }
  return match
}

function requireReferences(guide: BundledSkillGuide): readonly BundledSkillGuideReference[] {
  if (guide.references.length === 0) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Guide "${guide.name}" has no bundled references.`
    )
  }
  return guide.references
}

// A reference whose blocks are all withheld is not served at all.
async function servedReferences(
  guide: BundledSkillGuide,
  gate: HostGate,
  profile: HarnessProfile
): Promise<BundledSkillGuideReference[]> {
  const references = await Promise.all(
    requireReferences(guide).map(async ({ name, markdown }) => ({
      name,
      markdown: filterGuideProfileBlocks(await gate(markdown), profile)
    }))
  )
  return references.filter((reference) => reference.markdown.trim().length > 0)
}

async function requireReference(
  guide: BundledSkillGuide,
  requested: string,
  gate: HostGate,
  profile: HarnessProfile
): Promise<BundledSkillGuideReference> {
  const selector = normalizeReferenceSelector(requested)
  const match = requireReferences(guide).find((reference) => reference.name === selector)
  if (!match) {
    const available = (await servedReferences(guide, gate, profile))
      .map((reference) => reference.name)
      .join(', ')
    throw new RuntimeClientError(
      'invalid_argument',
      `Unknown reference "${requested}" for ${guide.name}. Available: ${available}`
    )
  }
  const hostFiltered = await gate(match.markdown)
  if (hostFiltered.trim().length === 0) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Reference "${requested}" for ${guide.name} is unavailable: the Knotport feature it covers is turned off on this host.`
    )
  }
  return { name: match.name, markdown: filterGuideProfileBlocks(hostFiltered, profile) }
}

// Composed at serve time so withheld references leave no trace in --full.
function composeFullGuide(
  markdown: string,
  references: readonly BundledSkillGuideReference[]
): string {
  if (references.length === 0) {
    return markdown
  }
  const header =
    '\n\n---\n\n# Bundled references\n\n' +
    'These references belong to the version-matched guide above. Read only the documents ' +
    'named by its action gates.\n'
  const documents = references
    .map(
      (reference) =>
        `\n<!-- bundled-reference: references/${reference.name}.md -->\n\n${reference.markdown.trimEnd()}\n`
    )
    .join('')
  return `${markdown.trimEnd()}${header}${documents}`
}

export const SKILL_GUIDE_GET_HANDLER: Record<string, CommandHandler> = {
  'skills get': async (ctx) => {
    const { flags, json } = ctx
    const selection = resolveSelection(flags)
    const guides = await loadCanonicalGuides()
    const guide = requireTopic(flags, guides)
    const gate = createHostGate(ctx)

    if (selection.card !== null) {
      const card = requireCard(guide, selection.card)
      writeStdoutLine(
        json
          ? JSON.stringify(
              {
                name: guide.name,
                card: card.name,
                topic: card.topic,
                summary: card.summary,
                bytes: card.bytes,
                markdown: card.markdown
              },
              null,
              2
            )
          : card.markdown
      )
      return
    }

    if (selection.listReferences) {
      const names = (await servedReferences(guide, gate, selection.profile)).map(
        (reference) => reference.name
      )
      writeStdoutLine(
        json ? JSON.stringify({ name: guide.name, references: names }, null, 2) : names.join('\n')
      )
      return
    }

    if (selection.reference !== null) {
      const reference = await requireReference(guide, selection.reference, gate, selection.profile)
      writeStdoutLine(
        json
          ? JSON.stringify(
              {
                name: guide.name,
                reference: reference.name,
                profile: selection.profile,
                markdown: reference.markdown
              },
              null,
              2
            )
          : reference.markdown
      )
      return
    }

    const kernel = filterGuideProfileBlocks(await gate(guide.markdown), selection.profile)
    const markdown =
      selection.full && guide.references.length > 0
        ? composeFullGuide(kernel, await servedReferences(guide, gate, selection.profile))
        : kernel
    writeStdoutLine(
      json
        ? JSON.stringify(
            { name: guide.name, full: selection.full, profile: selection.profile, markdown },
            null,
            2
          )
        : markdown
    )
  }
}
