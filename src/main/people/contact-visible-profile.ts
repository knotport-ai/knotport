// What a contact can already read on the owner's profile, in the form a bot's turn is given. It is built
// from the public card alone, so evidence notes and source filenames never reach it.
import type { PeopleAccountProfile } from '../../shared/conversations/people'
import { toPublicSharedProfileCard } from '../../shared/knotport-profiles/local-profile-card'
import {
  PROFILE_TOPIC_CATEGORIES,
  type ProfileTopicCategory
} from '../../shared/knotport-profiles/profile-topic-groups'

const TEXT_MAX = 2_000
const LINE_MAX = 200

export type ContactVisibleProfile = {
  displayName: string | null
  headline: string | null
  about: string | null
  /** The card's own text, which may repeat `about`. */
  bio: string | null
  focusAreas: string[]
  workingStyle: string[]
  /** Titles alone, under the heading the card shows them in. */
  topics: Partial<Record<ProfileTopicCategory, string[]>>
  location: string | null
  website: string | null
}

const textOf = (value: string | null | undefined, max: number): string | null =>
  value?.trim().slice(0, max) || null

/** What the service just said about telling one contact: `withheld` is its answer that there is nothing
 *  they may read, `unverified` is no answer, which allows nothing either. */
export type ContactProfileRead =
  | { status: 'shared'; profile: ContactVisibleProfile }
  | { status: 'withheld' }
  | { status: 'unverified' }

/** Null when the profile says nothing beyond the name everyone in the chat already sees. */
export function contactVisibleProfileOf(
  profile: Pick<
    PeopleAccountProfile,
    'displayName' | 'about' | 'location' | 'website' | 'profileCard'
  >
): ContactVisibleProfile | null {
  const card = profile.profileCard ? toPublicSharedProfileCard(profile.profileCard) : null
  const topics: ContactVisibleProfile['topics'] = {}
  for (const { category, label } of card?.workingOnGroups ?? []) {
    topics[category] = [...(topics[category] ?? []), label]
  }
  const visible: ContactVisibleProfile = {
    displayName: textOf(profile.displayName, LINE_MAX),
    headline: textOf(card?.headline, LINE_MAX),
    about: textOf(profile.about, TEXT_MAX),
    bio: textOf(card?.bio, TEXT_MAX),
    focusAreas: card?.focusAreas ?? [],
    workingStyle: card?.workingStyle ?? [],
    topics,
    location: textOf(profile.location, LINE_MAX),
    website: textOf(profile.website, LINE_MAX)
  }
  return saysSomething(visible) ? visible : null
}

const TEXT_FIELDS = ['headline', 'about', 'bio', 'location', 'website'] as const
const LIST_FIELDS = ['focusAreas', 'workingStyle'] as const

function saysSomething(profile: ContactVisibleProfile): boolean {
  return (
    TEXT_FIELDS.some((field) => profile[field] !== null) ||
    LIST_FIELDS.some((field) => profile[field].length > 0) ||
    Object.values(profile.topics).some((labels) => labels.length > 0)
  )
}

const holdsAll = (given: readonly string[], current: readonly string[] = []): boolean =>
  given.every((entry) => current.includes(entry))

/**
 * Whether everything in `given` still stands in the same place in `current`. A topic that moved from
 * working on to interests no longer says the same thing. Facts added or reordered take nothing back.
 */
export function stillShowsProfile(
  given: ContactVisibleProfile,
  current: ContactVisibleProfile
): boolean {
  return (
    TEXT_FIELDS.every((field) => given[field] === null || given[field] === current[field]) &&
    LIST_FIELDS.every((field) => holdsAll(given[field], current[field])) &&
    PROFILE_TOPIC_CATEGORIES.every((category) =>
      holdsAll(given.topics[category] ?? [], current.topics[category])
    )
  )
}
