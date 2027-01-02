// Wire parser for another account's public profile and card-access gated Profile Card.
import { z } from 'zod'
import {
  isProfileTopicCategory,
  isProfileTopicColorToken,
  stripPrivateTopicGroupEvidence,
  type ProfileTopicGroup
} from '../knotport-profiles/local-profile-card'
import {
  DEFAULT_PROFILE_CARD_DESIGN,
  isProfileCardDesign,
  isProfileCardIcon
} from '../knotport-profiles/profile-card-look'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { AccountIdSchema, type ContactProfileDetails, type SharedProfileCard } from './people'
import { InlineAvatarWire, personAvatarDescriptorOf } from './people-avatar-wire'

const ProfileTopicNoteWire = lazyZodSchema(() =>
  z.object({
    text: z.string(),
    sourceFile: z.string().nullish(),
    date: z.string().nullish()
  })
)

const ProfileTopicGroupWire = lazyZodSchema(() =>
  z.object({
    id: z.string().nullish(),
    label: z.string(),
    category: z.string().nullish(),
    colorToken: z.string().nullish(),
    firstSeen: z.string().nullish(),
    lastSeen: z.string().nullish(),
    notes: z.array(ProfileTopicNoteWire).nullish()
  })
)

const SharedProfileCardWire = lazyZodSchema(() =>
  z.object({
    headline: z.string().nullish(),
    bio: z.string().nullish(),
    focusAreas: z.array(z.string()).nullish(),
    workingStyle: z.array(z.string()).nullish(),
    workingOnGroups: z.array(ProfileTopicGroupWire).nullish(),
    cardDesign: z.string().nullish(),
    cardIcon: z.string().nullish(),
    builtBy: z.enum(['agent', 'fallback', 'manual']).nullish()
  })
)

const ContactProfileWire = lazyZodSchema(() =>
  z.object({
    accountId: AccountIdSchema,
    knotportId: z.string().nullish(),
    kordiId: z.string().nullish(),
    displayName: z.string().nullish(),
    about: z.string().nullish(),
    avatarUrl: z.string().nullish(),
    avatar: InlineAvatarWire.nullish(),
    location: z.string().nullish(),
    timeZone: z.string().nullish(),
    website: z.string().nullish(),
    isContact: z.boolean().optional(),
    isSelf: z.boolean().optional(),
    cardAccess: z.boolean().optional(),
    profileCard: SharedProfileCardWire.nullish()
  })
)

function cleanStringList(items: readonly string[] | null | undefined, maxCount: number): string[] {
  if (!items) {
    return []
  }
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of items) {
    const trimmed = raw.replace(/\s+/g, ' ').trim()
    if (!trimmed) {
      continue
    }
    const key = trimmed.toLowerCase()
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    result.push(trimmed)
    if (result.length >= maxCount) {
      break
    }
  }
  return result
}

function parseSharedProfileCard(
  wire: z.infer<typeof SharedProfileCardWire> | null | undefined
): SharedProfileCard | null {
  if (!wire) {
    return null
  }
  const headline = wire.headline?.trim() ?? ''
  const bio = wire.bio?.trim() ?? ''
  const focusAreas = cleanStringList(wire.focusAreas, 8)
  const workingStyle = cleanStringList(wire.workingStyle, 6)
  const rawGroups: ProfileTopicGroup[] = (wire.workingOnGroups ?? []).map((group) => ({
    id: group.id ?? '',
    label: group.label,
    category: isProfileTopicCategory(group.category) ? group.category : 'working_on',
    colorToken: isProfileTopicColorToken(group.colorToken) ? group.colorToken : 'cyan',
    notes: []
  }))
  const workingOnGroups = stripPrivateTopicGroupEvidence(rawGroups)
  const cardDesign = isProfileCardDesign(wire.cardDesign)
    ? wire.cardDesign
    : DEFAULT_PROFILE_CARD_DESIGN
  const cardIcon = isProfileCardIcon(wire.cardIcon) ? wire.cardIcon : null
  const builtBy = wire.builtBy ?? undefined
  if (
    !headline &&
    !bio &&
    focusAreas.length === 0 &&
    workingStyle.length === 0 &&
    workingOnGroups.length === 0
  ) {
    return null
  }
  return {
    headline,
    bio,
    focusAreas,
    workingStyle,
    ...(workingOnGroups.length > 0 ? { workingOnGroups } : {}),
    cardDesign,
    cardIcon,
    ...(builtBy ? { builtBy } : {})
  }
}

/** The card on the account's own record. One this build cannot read counts as none. */
export function parseOwnProfileCard(value: unknown): SharedProfileCard | null {
  const wire = SharedProfileCardWire.safeParse(value)
  return wire.success ? parseSharedProfileCard(wire.data) : null
}

/** `GET /v1/cloud/accounts/:id/profile` with card permission and optional profile card payload. */
export function parseContactProfile(value: unknown): ContactProfileDetails {
  const wire = ContactProfileWire.parse(value)
  const knotportId = (wire.knotportId ?? wire.kordiId)?.trim() || null
  const isContact = Boolean(wire.isContact)
  const isSelf = Boolean(wire.isSelf)
  const cardAccess = wire.cardAccess !== undefined ? wire.cardAccess : isContact || isSelf
  return {
    accountId: wire.accountId,
    knotportId,
    displayName: wire.displayName?.trim() || knotportId || wire.accountId,
    avatar: personAvatarDescriptorOf(wire.avatarUrl, wire.accountId, wire.avatar),
    about: wire.about?.trim() || null,
    location: wire.location?.trim() || null,
    timeZone: wire.timeZone?.trim() || null,
    website: wire.website?.trim() || null,
    isContact,
    isSelf,
    cardAccess,
    profileCard: cardAccess ? parseSharedProfileCard(wire.profileCard) : null
  }
}
