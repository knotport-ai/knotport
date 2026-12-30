// What the item of a proposal says when it closes, or stays, for something that happened to the proposal.
export const GOAL_CLOSE_NOTES = {
  declined: 'Your owner passed on this.',
  expired: 'Nobody answered this in time.',
  withdrawn: 'This no longer applies.',
  ended: 'The goal this came from has ended.',
  briefed: 'Your owner sees this in the Superagent’s briefing now.',
  covered: 'Something already open covers this.',
  beside: 'Something open on the same thing may already be this. Your owner was asked about it.',
  gone: 'The bot this was for is no longer here.'
} as const

/** The same, for an item its owner acted on: it is theirs, so nothing closes it for them. */
export const keptNote = (note: string): string =>
  `${note} You acted on this item, so it stays open.`
