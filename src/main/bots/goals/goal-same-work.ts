// When two pieces of work are one. Every place where two meet asks this: a look's second suggestion, a draft
// beside what is open, the rows of a briefing, the lines of a plan, and each yes. What is proved to be one is
// brought up and started once. What is proved to be two stays two, to the end. Where neither is proved nothing
// ends by itself: both stay in front of their owner, and a yes to the second one says first what is open.
import type { GoalActionKind, GoalWorkKind } from '../../../shared/bots/bot-goals'
import { suggestionTitleKey } from '../../../shared/bots/bot-look-around'
import { isCiTarget, isOneThing } from './goal-target'

/** A failure seen again within this long, before or after, is the same failure; else it is another. */
export const CI_FAILURE_WINDOW_MS = 3 * 24 * 60 * 60 * 1000

export type Kinship = 'same' | 'apart' | 'unsure'

export type Work = {
  title: string
  actionKind: GoalActionKind
  workKind: GoalWorkKind | null
  /** The bot it was handed to by name. Null where it is whoever brought it up that offers to do it. */
  assigneeBotId: string | null
}
/** What it is about, and when that last happened. */
export type Sighting = { scopeKey: string | null; seenAt: number }

const MADE: Partial<Record<GoalActionKind, GoalWorkKind>> = {
  draft_pr: 'change',
  doc_patch: 'change',
  reply_draft: 'reply'
}

/** How a title that says what it asks for opens. Only for one whose bot did not say, and only where the
 *  first word leaves no doubt: anything else, and every other language, stays unsaid. */
const OPENS: readonly (readonly [GoalWorkKind, RegExp])[] = [
  ['review', /^(?:re-?)?(?:review|approve)\b/i],
  ['change', /^(?:fix|repair|patch|implement|rebase|refactor|rewrite|resolve|address|upgrade)\b/i],
  ['reply', /^(?:reply|respond|answer)\b/i]
]

/** The kind of work an action is, or a title says; null when neither does. */
export const workKindOf = (actionKind: GoalActionKind, title: string): GoalWorkKind | null =>
  MADE[actionKind] ?? OPENS.find(([, opens]) => opens.test(title.trim()))?.[0] ?? null

/** A failure asks for one thing, to be mended, so work on one that says no more is that. */
const kindOn = ({ workKind }: Work, about: string | null): GoalWorkKind | null =>
  workKind ?? (isCiTarget(about) ? 'change' : null)

const differ = <T>(one: T | null, other: T | null): boolean =>
  one !== null && other !== null && one !== other

const made = ({ actionKind }: Work): GoalActionKind | null =>
  actionKind === 'suggest' ? null : actionKind

/** How two pieces of work on one thing go together. Two bots that each offer to do it offer one piece of
 *  work; handing it to each of two by name asks for both. One that does not say what kind of work it is may
 *  be any, so only the very same title proves it the same. */
export function workKinship(one: Work, other: Work, about: string | null): Kinship {
  const [kind, otherKind] = [kindOn(one, about), kindOn(other, about)]
  if (
    differ(one.assigneeBotId, other.assigneeBotId) ||
    differ(made(one), made(other)) ||
    differ(kind, otherKind)
  ) {
    return 'apart'
  }
  return (kind !== null && kind === otherKind) ||
    suggestionTitleKey(one.title) === suggestionTitleKey(other.title)
    ? 'same'
    : 'unsure'
}

/** Whether two sightings of one thing are one episode of it, whichever was read first. */
export const sameEpisode = (one: Sighting, other: Sighting): boolean =>
  !isCiTarget(one.scopeKey) || Math.abs(one.seenAt - other.seenAt) <= CI_FAILURE_WINDOW_MS

/** Whether both are known to be of failures, and of two: other tests, or the same ones days apart. */
export const twoFailures = (one: Sighting, other: Sighting): boolean =>
  isCiTarget(one.scopeKey) &&
  isCiTarget(other.scopeKey) &&
  !(one.scopeKey === other.scopeKey && sameEpisode(one, other))

/** The same of two proposals, or a proposal and what is open: about one thing, in one episode of it. */
export const kinshipOf = (one: Work & Sighting, other: Work & Sighting): Kinship =>
  isOneThing(one.scopeKey) && one.scopeKey === other.scopeKey && sameEpisode(one, other)
    ? workKinship(one, other, one.scopeKey)
    : 'apart'

/** One piece of work twice, by what the host can prove and no model has to say: the same pull request,
 *  issue or episode of a failure with a step that does the other's too, or one title in one place. One answer
 *  goes to all that are brought as one, so nothing less than this ever is. */
export const sameWork = (one: Work & Sighting, other: Work & Sighting): boolean =>
  one.scopeKey !== null &&
  one.scopeKey === other.scopeKey &&
  sameEpisode(one, other) &&
  workKinship(one, other, one.scopeKey) === 'same' &&
  (isOneThing(one.scopeKey) || suggestionTitleKey(one.title) === suggestionTitleKey(other.title))

/** Whether something is the same work as every one of these. One that says less than two others may be the
 *  same as each of them while they are not the same as each other. */
export const sameAsAll = (group: readonly (Work & Sighting)[], other: Work & Sighting): boolean =>
  group.every((one) => sameWork(one, other))

/** Those of the others that are one piece of work with the first, and with each of them taken before. */
export const onePieceWith = <T extends Work & Sighting>(first: T, others: readonly T[]): T[] =>
  others.reduce<T[]>(
    (taken, other) => (sameAsAll([first, ...taken], other) ? [...taken, other] : taken),
    []
  )
