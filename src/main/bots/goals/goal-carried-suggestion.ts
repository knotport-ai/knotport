// A Look around suggestion and the proposal that stands for it. A proposal stands for just what is listed:
// in these words, about exactly this, for this kind of work and this bot. Its owner is shown the
// suggestion, so a yes to it is never a yes to a proposal that says anything else.
import type { StoredGoalProposal } from './goal-proposal-row'
import type { GoalProposalInput, GoalProposalSource } from './goal-proposals'
import { sameEpisode, workKindOf, type Sighting } from './goal-same-work'
import { targetOfLink } from './goal-target'

/** A suggestion that is still open, as its proposal says it. */
export type GoalCarriedSuggestion = {
  said: Pick<GoalProposalInput, 'title' | 'why' | 'ask' | 'workKind'>
  suggestion: NonNullable<GoalProposalSource['suggestion']>
  /** The bot it names to start on it. */
  assigneeBotId?: string
  /** What its proposal was about when it was made for it, or its host found before there was one. */
  sighting?: Sighting
}
/** The same as Up next lists it, by the proposal it is listed with. */
export type GoalListedSuggestion = GoalCarriedSuggestion & { proposalId: string | null }

/** Whether a proposal is that suggestion: in its words, about exactly what it was listed as, for the same kind
 *  of work, and for the bot it names to start on. One repository is not another, nor no place at all, and a
 *  failure is that one of those days. An older Knotport kept only the link, which then says it all. */
export function isCarriedAs(
  proposal: StoredGoalProposal,
  { said, suggestion: { link }, assigneeBotId, sighting }: GoalCarriedSuggestion
): boolean {
  const scopeKey = sighting ? sighting.scopeKey : link ? targetOfLink(link) : null
  return (
    proposal.scopeKey === scopeKey &&
    (sighting === undefined || sameEpisode(proposal, sighting)) &&
    proposal.title === said.title &&
    proposal.why === said.why &&
    proposal.ask === said.ask &&
    proposal.actionKind === 'suggest' &&
    proposal.workKind === (said.workKind ?? workKindOf('suggest', said.title)) &&
    proposal.assigneeBotId === (assigneeBotId ?? null)
  )
}

/** Whether a yes to what Up next lists is a yes to this proposal. */
export const isAsListed = (
  proposal: StoredGoalProposal,
  { proposalId, ...listed }: GoalListedSuggestion
): boolean =>
  proposal.id === proposalId &&
  proposal.suggestionId === listed.suggestion.id &&
  isCarriedAs(proposal, listed)
