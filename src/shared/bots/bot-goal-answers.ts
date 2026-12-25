import type { GoalProposalResponse } from './bot-goals'

/** What the owner can answer a proposal with; the words are what the answer says in its item, and what
 *  an answer sent as text is read by. */
export const GOAL_ANSWERS: Record<GoalProposalResponse, string> = {
  accept: 'Go ahead',
  not_now: 'Not now',
  less_like_this: 'Less like this',
  auto_draft_next: 'Go ahead, and prepare drafts for this next time'
}
