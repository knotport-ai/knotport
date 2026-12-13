import { isValidExplicitFocusTag } from './profile-digest-quality'
import {
  DEFAULT_PROFILE_CARD_DESIGN,
  isProfileCardDesign,
  isProfileCardIcon,
  type ProfileCardDesign,
  type ProfileCardIcon
} from './profile-card-look'
import {
  normalizeProfileTopicGroups,
  topicColorTokenForIndex,
  type ProfileTopicGroup
} from './profile-topic-groups'

export type {
  ProfileCardColourDesign,
  ProfileCardDesign,
  ProfileCardIcon,
  ProfileCardThemeDesign
} from './profile-card-look'

export {
  isProfileTopicCategory,
  isProfileTopicColorToken,
  LOCAL_PROFILE_CARD_MAX_NOTE_TEXT,
  LOCAL_PROFILE_CARD_MAX_NOTES_PER_TOPIC,
  LOCAL_PROFILE_CARD_MAX_TOPIC_GROUPS,
  LOCAL_PROFILE_CARD_MAX_TOPIC_LABEL,
  normalizeProfileTopicGroups,
  PROFILE_TOPIC_CATEGORIES,
  PROFILE_TOPIC_COLOR_TOKENS,
  slugifyTopicId,
  stripPrivateTopicGroupEvidence,
  topicColorTokenForIndex,
  type ProfileTopicCategory,
  type ProfileTopicColorToken,
  type ProfileTopicGroup,
  type ProfileTopicNote
} from './profile-topic-groups'

export type LocalAgentMarkdownCategory = 'identity' | 'instructions' | 'memory' | 'workspace'

export type LocalProfileCardBuiltBy = 'agent' | 'fallback' | 'manual'

export type LocalAgentMarkdownExtracted = {
  displayName?: string
  headline?: string
  bio?: string
  workingStyle: string[]
  focusAreas: string[]
  facts: string[]
  topicGroups?: ProfileTopicGroup[]
}

export type LocalAgentMarkdownSource = {
  id: string
  fileName: string
  displayPath: string
  category: LocalAgentMarkdownCategory
  byteSize: number
  modifiedAt: number
  excerpt: string
  extracted: LocalAgentMarkdownExtracted
}

export type LocalAgentMarkdownScanResult = {
  scannedAt: number
  sources: LocalAgentMarkdownSource[]
}

export type LocalProfileCardSourceAttribution = {
  id: string
  fileName: string
  displayPath: string
  category: LocalAgentMarkdownCategory
}

export type LocalProfileCard = {
  displayName: string
  headline: string
  bio: string
  focusAreas: string[]
  workingStyle: string[]
  workingOnGroups?: ProfileTopicGroup[]
  cardDesign: ProfileCardDesign
  cardIcon: ProfileCardIcon | null
  builtBy?: LocalProfileCardBuiltBy
  agentLabel?: string
  sources: LocalProfileCardSourceAttribution[]
  updatedAt: number
}

export type SaveLocalProfileCardArgs = {
  displayName?: string
  headline?: string
  bio?: string
  focusAreas?: string[]
  workingStyle?: string[]
  workingOnGroups?: ProfileTopicGroup[]
  cardDesign?: ProfileCardDesign
  cardIcon?: ProfileCardIcon | null
  builtBy?: LocalProfileCardBuiltBy
  agentLabel?: string
  sources?: LocalProfileCardSourceAttribution[]
}

export type BuildProfileCardWithAgentOptions = {
  preserveLook?: boolean
  fallbackDisplayName?: string
}

export type BuildProfileCardWithAgentResult = {
  card: LocalProfileCard | null
  builtBy: 'agent' | 'fallback' | 'failed'
  agentLabel?: string
  fallbackReason?: string
  triedAgents?: string[]
}

export const LOCAL_PROFILE_CARD_MAX_DISPLAY_NAME = 80
export const LOCAL_PROFILE_CARD_MAX_HEADLINE = 120
export const LOCAL_PROFILE_CARD_MAX_BIO = 280
export const LOCAL_PROFILE_CARD_MAX_FOCUS_AREAS = 8
export const LOCAL_PROFILE_CARD_MAX_WORKING_STYLE = 6
export const LOCAL_PROFILE_CARD_MAX_ITEM_LENGTH = 100
export const LOCAL_PROFILE_CARD_MAX_SOURCES = 24

const CATEGORY_PRIORITY: Record<LocalAgentMarkdownCategory, number> = {
  identity: 0,
  memory: 1,
  instructions: 2,
  workspace: 3
}

function cleanText(value: string | undefined, maxLength: number): string {
  if (!value) {
    return ''
  }
  const normalized = value.replace(/\s+/g, ' ').trim()
  return normalized.length <= maxLength
    ? normalized
    : `${normalized.slice(0, maxLength - 1).trimEnd()}…`
}

export function deduplicateStrings(
  items: readonly string[],
  maxCount: number,
  maxLength = LOCAL_PROFILE_CARD_MAX_ITEM_LENGTH
): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of items) {
    const cleaned = cleanText(raw, maxLength)
    if (!cleaned) {
      continue
    }
    const key = cleaned.toLowerCase()
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    result.push(cleaned)
    if (result.length >= maxCount) {
      break
    }
  }
  return result
}

export function normalizeLocalProfileCard(
  input: SaveLocalProfileCardArgs,
  updatedAt = Date.now()
): LocalProfileCard {
  const sources: LocalProfileCardSourceAttribution[] = []
  const seenSourceIds = new Set<string>()
  for (const source of input.sources ?? []) {
    const id = source.id.trim()
    if (!id || seenSourceIds.has(id)) {
      continue
    }
    seenSourceIds.add(id)
    sources.push({
      id,
      fileName: cleanText(source.fileName, 120),
      displayPath: cleanText(source.displayPath, 260),
      category: source.category
    })
    if (sources.length >= LOCAL_PROFILE_CARD_MAX_SOURCES) {
      break
    }
  }
  const workingOnGroups = normalizeProfileTopicGroups(input.workingOnGroups)
  const cardDesign = isProfileCardDesign(input.cardDesign)
    ? input.cardDesign
    : DEFAULT_PROFILE_CARD_DESIGN
  const cardIcon = isProfileCardIcon(input.cardIcon) ? input.cardIcon : null
  const builtBy =
    input.builtBy === 'agent' || input.builtBy === 'fallback' || input.builtBy === 'manual'
      ? input.builtBy
      : undefined
  const agentLabel = cleanText(input.agentLabel, 48) || undefined
  const validFocusAreas = (input.focusAreas ?? []).filter((item) => isValidExplicitFocusTag(item))
  return {
    displayName: cleanText(input.displayName, LOCAL_PROFILE_CARD_MAX_DISPLAY_NAME),
    headline: cleanText(input.headline, LOCAL_PROFILE_CARD_MAX_HEADLINE),
    bio: cleanText(input.bio, LOCAL_PROFILE_CARD_MAX_BIO),
    focusAreas: deduplicateStrings(validFocusAreas, LOCAL_PROFILE_CARD_MAX_FOCUS_AREAS, 48),
    workingStyle: deduplicateStrings(
      input.workingStyle ?? [],
      LOCAL_PROFILE_CARD_MAX_WORKING_STYLE,
      LOCAL_PROFILE_CARD_MAX_ITEM_LENGTH
    ),
    ...(workingOnGroups.length > 0 ? { workingOnGroups } : {}),
    cardDesign,
    cardIcon,
    ...(builtBy ? { builtBy } : {}),
    ...(agentLabel ? { agentLabel } : {}),
    sources,
    updatedAt
  }
}

export {
  toPublicSharedProfileCard,
  type PublicSharedProfileCardPayload
} from './public-profile-card-sanitizer'

export function hasLocalProfileCardContent(card: LocalProfileCard | null | undefined): boolean {
  if (!card) {
    return false
  }
  return Boolean(
    card.displayName ||
    card.headline ||
    card.bio ||
    card.focusAreas.length > 0 ||
    card.workingStyle.length > 0 ||
    (card.workingOnGroups && card.workingOnGroups.length > 0)
  )
}

export function synthesizeLocalProfileCard(
  selectedSources: readonly LocalAgentMarkdownSource[],
  existing?: LocalProfileCard | null
): LocalProfileCard {
  const ordered = [...selectedSources].sort(
    (a, b) =>
      CATEGORY_PRIORITY[a.category] - CATEGORY_PRIORITY[b.category] || b.modifiedAt - a.modifiedAt
  )

  const displayName =
    ordered.find((s) => s.extracted.displayName)?.extracted.displayName ??
    existing?.displayName ??
    ''
  const headline =
    ordered.find((s) => s.extracted.headline)?.extracted.headline ?? existing?.headline ?? ''
  const bioParts = ordered
    .map((s) => s.extracted.bio)
    .filter((value): value is string => Boolean(value && value.trim()))
  const bio =
    bioParts.length > 0
      ? cleanText(bioParts.slice(0, 2).join(' '), LOCAL_PROFILE_CARD_MAX_BIO)
      : (existing?.bio ?? '')

  const workingOnGroups = normalizeProfileTopicGroups(
    ordered.flatMap((s) => s.extracted.topicGroups ?? [])
  ).map((group, index) => ({ ...group, colorToken: topicColorTokenForIndex(index) }))

  const activeGroupLabels = workingOnGroups
    .filter((g) => g.category === 'working_on' || g.category === 'interests')
    .map((g) => g.label)

  const focusAreas = deduplicateStrings(
    [...activeGroupLabels, ...ordered.flatMap((s) => s.extracted.focusAreas)],
    LOCAL_PROFILE_CARD_MAX_FOCUS_AREAS,
    48
  )
  const workingStyle = deduplicateStrings(
    ordered.flatMap((s) => s.extracted.workingStyle),
    LOCAL_PROFILE_CARD_MAX_WORKING_STYLE,
    LOCAL_PROFILE_CARD_MAX_ITEM_LENGTH
  )

  return normalizeLocalProfileCard({
    displayName,
    headline,
    bio,
    focusAreas: focusAreas.length > 0 ? focusAreas : (existing?.focusAreas ?? []),
    workingStyle: workingStyle.length > 0 ? workingStyle : (existing?.workingStyle ?? []),
    workingOnGroups:
      workingOnGroups.length > 0 ? workingOnGroups : (existing?.workingOnGroups ?? []),
    cardDesign: existing?.cardDesign ?? DEFAULT_PROFILE_CARD_DESIGN,
    cardIcon: existing?.cardIcon ?? null,
    builtBy: 'fallback',
    sources: ordered.map((source) => ({
      id: source.id,
      fileName: source.fileName,
      displayPath: source.displayPath,
      category: source.category
    }))
  })
}
