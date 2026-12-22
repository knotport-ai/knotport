// What the owner can answer to an open conflict, and the English words the decision card uses.
import { sliceAtCodeUnitLimit } from '../text/surrogate-safe-text-slice'
import type { ConsensusChallenge } from './consensus-types'

export const CONFLICT_CHOICES = [
  'side_a',
  'side_b',
  'proposal',
  'divergence',
  'not_conflict'
] as const
export type ConflictChoice = (typeof CONFLICT_CHOICES)[number]
export type ConflictAnswer = ConflictChoice | { words: string }

const MAX_LABEL_CHARS = 150

/** Keeps the front, which says what the option does, and shortens the agent's words after it. */
function optionLabel(lead: string, words: string): string {
  const label = `${lead}: ${words}`
  return label.length <= MAX_LABEL_CHARS
    ? label
    : `${sliceAtCodeUnitLimit(label, MAX_LABEL_CHARS - 1).trimEnd()}…`
}

/** Two agents of one kind can share a name; the owner must still be able to tell the sides apart. */
export function conflictSideNames({ parties: [a, b] }: ConsensusChallenge): [string, string] {
  return a.label === b.label ? [`${a.label} A`, `${b.label} B`] : [a.label, b.label]
}

export function conflictOptions(
  challenge: ConsensusChallenge
): { choice: ConflictChoice; label: string }[] {
  const [a, b] = challenge.parties
  const [nameA, nameB] = conflictSideNames(challenge)
  return [
    { choice: 'side_a', label: optionLabel(`Go with ${nameA}`, a.stance) },
    { choice: 'side_b', label: optionLabel(`Go with ${nameB}`, b.stance) },
    ...(challenge.proposal
      ? [
          {
            choice: 'proposal' as const,
            label: optionLabel('Adopt the proposal', challenge.proposal)
          }
        ]
      : []),
    { choice: 'divergence', label: 'Continue separately (known divergence)' },
    { choice: 'not_conflict', label: 'Not a conflict' }
  ]
}

/** The owner's reply on the card: one of its options, or their own words as the conclusion. */
export function conflictAnswerOf(challenge: ConsensusChallenge, reply: string): ConflictAnswer {
  const words = reply.trim()
  return conflictOptions(challenge).find((option) => option.label === words)?.choice ?? { words }
}

export function conflictCardTitle(challenge: ConsensusChallenge): string {
  return sliceAtCodeUnitLimit(`Design conflict: ${challenge.question}`, 200)
}

export function conflictCardContext(challenge: ConsensusChallenge): string {
  const [a, b] = challenge.parties
  const [nameA, nameB] = conflictSideNames(challenge)
  return [
    `${nameA}: "${a.stance}"`,
    `${nameB}: "${b.stance}"`,
    ...(challenge.why ? [`Why they collide: ${challenge.why}`] : [])
  ].join('\n')
}

/** What the record says once the owner lets both sides go on as they are. */
export function divergenceClaim(challenge: ConsensusChallenge): string {
  const [a, b] = challenge.parties
  const [nameA, nameB] = conflictSideNames(challenge)
  return `Known divergence: ${nameA} goes with "${a.stance}"; ${nameB} goes with "${b.stance}".`
}

export function conflictNotice(
  number: number,
  question: string
): { subject: string; body: string } {
  return {
    subject: `Open design conflict #${number}`,
    body:
      `[knotport-consensus:#${number}] Your work overlaps an open design conflict: "${question}". ` +
      `Hold the part it touches; everything else can continue. Details: knotport collab consensus read ${number}`
  }
}

export function conflictRefusal(number: number, question: string): string {
  return (
    `[knotport-consensus:#${number}] This file is inside an open design conflict: "${question}". ` +
    `Other work can continue. Wait for the owner's decision, or see: knotport collab consensus read ${number}`
  )
}

export function conclusionNotice(
  number: number,
  conclusion: string
): { subject: string; body: string } {
  return {
    subject: `Design conflict #${number} is settled`,
    body: `[knotport-consensus:#${number}] The owner decided: ${conclusion} You can continue the part you held.`
  }
}

export function adjacentNotice(note: string): { subject: string; body: string } {
  return {
    subject: 'Another agent is working close by',
    body: `[knotport-consensus] ${note} Nothing is blocked. See who else is active: knotport collab signal list`
  }
}
