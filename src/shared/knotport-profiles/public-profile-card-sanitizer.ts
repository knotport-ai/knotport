import {
  DEFAULT_PROFILE_CARD_DESIGN,
  isProfileCardDesign,
  isProfileCardIcon,
  type ProfileCardDesign,
  type ProfileCardIcon
} from './profile-card-look'
import { isValidExplicitFocusTag } from './profile-digest-quality'
import { stripPrivateTopicGroupEvidence, type ProfileTopicGroup } from './profile-topic-groups'

export type PublicSharedProfileCardPayload = {
  headline: string
  bio: string
  focusAreas: string[]
  workingStyle: string[]
  workingOnGroups?: ProfileTopicGroup[]
  cardDesign: ProfileCardDesign
  cardIcon: ProfileCardIcon | null
  builtBy?: 'agent' | 'fallback' | 'manual'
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

function dedupe(items: readonly string[], maxCount: number, maxLength: number): string[] {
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

/**
 * Strips all private evidence notes, source filenames, and local attributions before a
 * profile card is uploaded to Knotport cloud or shared with contacts.
 */
export function toPublicSharedProfileCard(card: {
  headline: string
  bio: string
  focusAreas: readonly string[]
  workingStyle: readonly string[]
  workingOnGroups?: readonly ProfileTopicGroup[]
  cardDesign: ProfileCardDesign
  cardIcon: ProfileCardIcon | null
  builtBy?: 'agent' | 'fallback' | 'manual'
}): PublicSharedProfileCardPayload {
  const publicGroups = stripPrivateTopicGroupEvidence(card.workingOnGroups)
  const validFocusAreas = card.focusAreas.filter((item) => isValidExplicitFocusTag(item))
  return {
    headline: cleanText(card.headline, 120),
    bio: cleanText(card.bio, 280),
    focusAreas: dedupe(validFocusAreas, 8, 48),
    workingStyle: dedupe(card.workingStyle, 6, 100),
    ...(publicGroups.length > 0 ? { workingOnGroups: publicGroups } : {}),
    cardDesign: isProfileCardDesign(card.cardDesign)
      ? card.cardDesign
      : DEFAULT_PROFILE_CARD_DESIGN,
    cardIcon: isProfileCardIcon(card.cardIcon) ? card.cardIcon : null,
    ...(card.builtBy ? { builtBy: card.builtBy } : {})
  }
}
