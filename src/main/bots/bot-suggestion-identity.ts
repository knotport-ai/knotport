// Which suggestion is which. One suggestion is one thing its owner can say yes to: what it is about, what it
// asks for and the bot that would start on it. Change any of that and it is another one, with an id of its own.
import { createHash } from 'node:crypto'
import type { GoalWorkKind } from '../../shared/bots/bot-goals'
import { suggestionTitleKey, type Suggestion } from '../../shared/bots/bot-look-around'
import type { CiSightings } from './goals/goal-ci-target'
import {
  twoFailures,
  workKindOf,
  workKinship,
  type Sighting,
  type Work
} from './goals/goal-same-work'
import { isOneThing, isWholeRunPage, targetOfLink } from './goals/goal-target'

export type Suggested = Pick<Suggestion, 'title' | 'link'> & {
  workKind?: GoalWorkKind
  assigneeBotId?: string
  /** What it was about when its host last looked: of a run's address, the failure it showed then. */
  sighting?: Sighting
}
type Said = Suggested & Pick<Suggestion, 'why' | 'ask'>

export const suggestedWork = ({ title, workKind, assigneeBotId }: Suggested): Work => ({
  title,
  actionKind: 'suggest',
  workKind: workKind ?? workKindOf('suggest', title),
  assigneeBotId: assigneeBotId ?? null
})

const OLD_LINK_KEY = 'link:'

/** What a suggestion is about: exactly what its link opens, as the goals say it, else its title. A whole
 *  repository is a place with many things in it, so there its title says which. */
export function suggestionThing({ title, link }: Pick<Suggested, 'title' | 'link'>): string {
  const target = link ? targetOfLink(link) : null
  const named = `${target === null ? '' : `in:${target} `}title:${suggestionTitleKey(title)}`
  return isOneThing(target) ? `about:${target}` : named
}

/** A dismissed one keeps what it was about in place of its link. An older Knotport kept its link without what
 *  tells two pages of one address apart, so such a record is only about the page it still names in full. */
type Kept = Suggested & { key?: string }
const thingOf = ({ title, link, key }: Kept): string =>
  key?.startsWith(OLD_LINK_KEY)
    ? suggestionThing({ title, link: `https://${key.slice(OLD_LINK_KEY.length)}` })
    : (key ?? suggestionThing({ title, link }))

/** What a suggestion is about by what its host read of the link: the failure a run shows, as old as that run
 *  says, else what the link opens. */
export function suggestionSighting(
  link: string | undefined,
  targets: CiSightings,
  now: number
): Sighting {
  const shown = link === undefined ? undefined : targets[link]
  return shown
    ? { scopeKey: shown.key, seenAt: shown.at }
    : { scopeKey: link === undefined ? null : targetOfLink(link), seenAt: now }
}

/** Whether two suggestions, listed or dismissed, ask for one piece of work on one thing. A run's address shows
 *  another failure once it was run again, so two that are known to be of two failures stay two. */
export const isOneSuggestion = (one: Kept, other: Kept): boolean =>
  thingOf(one) === thingOf(other) &&
  workKinship(suggestedWork(one), suggestedWork(other), null) === 'same' &&
  !(one.sighting && other.sighting && twoFailures(one.sighting, other.sighting))

/** Whether two were listed at one run's own address and are known to be of two failures, as when it was run
 *  again in between. */
export function areTwoFailuresOfRun(one: Suggested, other: Suggested): boolean {
  const page = one.link ? targetOfLink(one.link) : null
  return (
    page !== null &&
    isWholeRunPage(page) &&
    other.link !== undefined &&
    targetOfLink(other.link) === page &&
    one.sighting !== undefined &&
    other.sighting !== undefined &&
    twoFailures(one.sighting, other.sighting)
  )
}

/** Everything its owner says yes to, in short. A client sends back the one it showed. */
export function suggestionRevision(said: Said): string {
  const { title, why, ask, link, assigneeBotId } = said
  const parts = [title, why, ask, link ?? null, suggestedWork(said).workKind, assigneeBotId ?? null]
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16)
}
