import {
  normalizeLocalProfileCard,
  toPublicSharedProfileCard,
  type LocalProfileCard,
  type LocalProfileCardBuiltBy,
  type LocalProfileCardSourceAttribution,
  type ProfileTopicGroup
} from '../../../../../../shared/knotport-profiles/local-profile-card'
import type {
  ProfileCardDesign,
  ProfileCardIcon
} from '../../../../../../shared/knotport-profiles/profile-card-look'

export type ProfileCardDraft = {
  headline: string
  bio: string
  focusAreasText: string
  workingStyleText: string
}

export type LocalProfileCardSaveInput = {
  displayName?: string
  headline: string
  bio: string
  focusAreas: string[]
  workingStyle: string[]
  workingOnGroups?: ProfileTopicGroup[]
  cardDesign: ProfileCardDesign
  cardIcon: ProfileCardIcon | null
  builtBy?: LocalProfileCardBuiltBy
  sources: LocalProfileCardSourceAttribution[]
}

export function cardToDraft(card: LocalProfileCard | null): ProfileCardDraft {
  return {
    headline: card?.headline ?? '',
    bio: card?.bio ?? '',
    focusAreasText: card?.focusAreas.join(', ') ?? '',
    workingStyleText: card?.workingStyle.join('\n') ?? ''
  }
}

export function isProfileCardDraftDirty(
  draft: ProfileCardDraft,
  savedCard: LocalProfileCard | null
): boolean {
  const baseline = cardToDraft(savedCard)
  return (
    draft.headline.trim() !== baseline.headline.trim() ||
    draft.bio.trim() !== baseline.bio.trim() ||
    draft.focusAreasText.trim() !== baseline.focusAreasText.trim() ||
    draft.workingStyleText.trim() !== baseline.workingStyleText.trim()
  )
}

export function toggleStringSetItem(prev: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(prev)
  if (next.has(id)) {
    next.delete(id)
  } else {
    next.add(id)
  }
  return next
}

export function syncCloudProfileBio(
  cloudUserId: string | undefined,
  bio: string,
  card?: LocalProfileCard | null
): void {
  if (!cloudUserId || typeof window.api?.people?.updateAccountProfile !== 'function') {
    return
  }
  // Never upload private evidence notes, source .md filenames, or local attributions to cloud.
  const profileCard = card ? toPublicSharedProfileCard(card) : undefined
  if (!bio && !profileCard) {
    return
  }
  void window.api.people
    .updateAccountProfile({
      ...(bio ? { about: bio } : {}),
      ...(profileCard ? { profileCard } : {})
    })
    .catch(() => undefined)
}

export function buildNormalizedCardSaveInput(
  input: LocalProfileCardSaveInput
): LocalProfileCardSaveInput {
  const normalized = normalizeLocalProfileCard(input)
  return {
    displayName: normalized.displayName,
    headline: normalized.headline,
    bio: normalized.bio,
    focusAreas: normalized.focusAreas,
    workingStyle: normalized.workingStyle,
    ...(normalized.workingOnGroups ? { workingOnGroups: normalized.workingOnGroups } : {}),
    cardDesign: normalized.cardDesign,
    cardIcon: normalized.cardIcon,
    builtBy: normalized.builtBy,
    sources: normalized.sources
  }
}

const LOCAL_PROFILE_CARD_EVENT = 'knotport:local-profile-card-changed'

export function notifyLocalProfileCardChanged(card: LocalProfileCard | null): void {
  if (typeof window === 'undefined') {
    return
  }
  window.dispatchEvent(
    new CustomEvent<LocalProfileCard | null>(LOCAL_PROFILE_CARD_EVENT, { detail: card })
  )
}

export function subscribeLocalProfileCardChanged(
  listener: (card: LocalProfileCard | null) => void
): () => void {
  if (typeof window === 'undefined') {
    return () => undefined
  }
  const handler = (event: Event): void => {
    if (event instanceof CustomEvent) {
      listener(event.detail ?? null)
    }
  }
  window.addEventListener(LOCAL_PROFILE_CARD_EVENT, handler)
  return () => window.removeEventListener(LOCAL_PROFILE_CARD_EVENT, handler)
}

export function formatMarkdownByteSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  const kb = bytes / 1024
  return kb >= 10 ? `${Math.round(kb)} KB` : `${kb.toFixed(1)} KB`
}

export function parseFocusAreasInput(raw: string): string[] {
  return raw
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter(Boolean)
}

export function parseWorkingStyleInput(raw: string): string[] {
  return raw
    .split('\n')
    .map((line) => line.replace(/^\s*[-*•]\s*/, '').trim())
    .filter(Boolean)
}
